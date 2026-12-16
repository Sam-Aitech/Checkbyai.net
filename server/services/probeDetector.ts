/**
 * Probe-family detector, SHADOW MODE.
 *
 * Observes each verification upload, links it to earlier uploads whose bodies match (see
 * probeFamily.ts), and logs when one account, or the whole service, has submitted several distinct
 * edited copies of one body. It never blocks, delays or alters a request: the caller ignores the
 * return value and every failure is swallowed. The point of this phase is to measure real traffic
 * and pick thresholds before anything enforces.
 *
 * State is deliberately small and short-lived: file hashes and truncated stream hashes only (no
 * file content), 7-day TTL, Redis with an in-memory fallback.
 */
import { getRedis } from '../utils/redisClient';
import { logger } from '../utils/logger';
import {
  computeBodyFingerprint,
  familyRelation,
  type BodyFingerprint,
  type FamilyRelation,
} from './probeFamily';

/** Distinct whole-file hashes in one body family needed to flag it. */
export const PROBE_FLAG_THRESHOLD = 3;
export const PROBE_WINDOW_SECONDS = 7 * 24 * 60 * 60;
/** Uploads remembered per user. */
export const PROBE_USER_HISTORY = 50;

export interface ProbeEntry {
  /** Whole-file SHA-256 (the existing `documentHash`). */
  h: string;
  k: string;
  s: string[];
}

export interface ProbeStore {
  recent(userId: string): Promise<ProbeEntry[]>;
  remember(userId: string, entry: ProbeEntry): Promise<void>;
  /** Record `documentHash` under `bodyKey` across all users; returns distinct hashes seen. */
  noteGlobal(bodyKey: string, documentHash: string): Promise<number>;
}

export interface ProbeAssessment {
  /** Distinct file hashes with an identical body for this user, including this upload. */
  userExact: number;
  /** Distinct file hashes with a mostly overlapping body for this user, including this upload. */
  userSimilar: number;
  /** Distinct file hashes with an identical body across all users, including this upload. */
  globalExact: number;
  flagged: boolean;
  reason: 'user_exact' | 'user_similar' | 'global_exact' | null;
}

// ── Stores ────────────────────────────────────────────────────────────────────

const userKey = (userId: string): string => `probe:user:${userId}`;
const bodyKeyOf = (bodyKey: string): string => `probe:body:${bodyKey}`;

class RedisProbeStore implements ProbeStore {
  constructor(private readonly redis: NonNullable<ReturnType<typeof getRedis>>) {}

  async recent(userId: string): Promise<ProbeEntry[]> {
    const rows = await this.redis.lrange(userKey(userId), 0, PROBE_USER_HISTORY - 1);
    const entries: ProbeEntry[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row) as ProbeEntry;
        if (typeof parsed.h === 'string' && typeof parsed.k === 'string' && Array.isArray(parsed.s)) entries.push(parsed);
      } catch {
        // ignore a corrupt row
      }
    }
    return entries;
  }

  async remember(userId: string, entry: ProbeEntry): Promise<void> {
    const key = userKey(userId);
    await this.redis
      .multi()
      .lpush(key, JSON.stringify(entry))
      .ltrim(key, 0, PROBE_USER_HISTORY - 1)
      .expire(key, PROBE_WINDOW_SECONDS)
      .exec();
  }

  async noteGlobal(bodyKey: string, documentHash: string): Promise<number> {
    const key = bodyKeyOf(bodyKey);
    const results = await this.redis.multi().sadd(key, documentHash).expire(key, PROBE_WINDOW_SECONDS).scard(key).exec();
    const card = results?.[2]?.[1];
    return typeof card === 'number' ? card : 1;
  }
}

const MEMORY_MAX_USERS = 5000;
const MEMORY_MAX_BODIES = 20000;

/** Process-local fallback (dev, tests, Redis outage). Bounded so it cannot grow without limit. */
export class MemoryProbeStore implements ProbeStore {
  private readonly users = new Map<string, { entries: ProbeEntry[]; expires: number }>();
  private readonly bodies = new Map<string, { hashes: Set<string>; expires: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async recent(userId: string): Promise<ProbeEntry[]> {
    const row = this.users.get(userId);
    if (!row || row.expires <= this.now()) return [];
    return [...row.entries];
  }

  async remember(userId: string, entry: ProbeEntry): Promise<void> {
    const live = (await this.recent(userId)).slice(0, PROBE_USER_HISTORY - 1);
    if (!this.users.has(userId) && this.users.size >= MEMORY_MAX_USERS) {
      const oldest = this.users.keys().next().value;
      if (oldest !== undefined) this.users.delete(oldest);
    }
    this.users.set(userId, { entries: [entry, ...live], expires: this.now() + PROBE_WINDOW_SECONDS * 1000 });
  }

  async noteGlobal(bodyKey: string, documentHash: string): Promise<number> {
    const existing = this.bodies.get(bodyKey);
    const row = existing && existing.expires > this.now() ? existing : { hashes: new Set<string>(), expires: 0 };
    if (!existing && this.bodies.size >= MEMORY_MAX_BODIES) {
      const oldest = this.bodies.keys().next().value;
      if (oldest !== undefined) this.bodies.delete(oldest);
    }
    row.hashes.add(documentHash);
    row.expires = this.now() + PROBE_WINDOW_SECONDS * 1000;
    this.bodies.set(bodyKey, row);
    return row.hashes.size;
  }
}

const fallbackStore = new MemoryProbeStore();

/** Resolved per call so Redis is used as soon as it connects, and memory takes over if it is absent. */
export function getProbeStore(): ProbeStore {
  const redis = getRedis();
  return redis ? new RedisProbeStore(redis) : fallbackStore;
}

// ── Assessment ────────────────────────────────────────────────────────────────

/** Pure: counts a new upload against a user's earlier uploads. Does not touch any store. */
export function assessAgainstHistory(
  current: { documentHash: string; fingerprint: BodyFingerprint },
  history: readonly ProbeEntry[],
  globalExact: number,
): ProbeAssessment {
  const exact = new Set<string>([current.documentHash]);
  const similar = new Set<string>([current.documentHash]);
  for (const entry of history) {
    const relation: FamilyRelation = familyRelation(current.fingerprint, { bodyKey: entry.k, streamHashes: entry.s });
    if (relation === 'exact') exact.add(entry.h);
    if (relation !== 'none') similar.add(entry.h);
  }

  const reason: ProbeAssessment['reason'] =
    exact.size >= PROBE_FLAG_THRESHOLD ? 'user_exact'
    : similar.size >= PROBE_FLAG_THRESHOLD ? 'user_similar'
    : globalExact >= PROBE_FLAG_THRESHOLD ? 'global_exact'
    : null;

  return { userExact: exact.size, userSimilar: similar.size, globalExact, flagged: reason !== null, reason };
}

export interface ProbeObservationInput {
  userId: string;
  documentHash: string;
  /** The PDF as a 'binary' (latin1) string. */
  binary: string;
  /** Already-hashed client IP; never the raw address. */
  ipHash?: string;
}

export type ProbeMode = 'off' | 'shadow' | 'enforce';
export type ProbeReason = NonNullable<ProbeAssessment['reason']>;

/**
 * PROBE_MODE=off|shadow|enforce. Anything else, including a typo, means `shadow`: a misspelt value
 * must never silently start holding customers. PROBE_SHADOW_DISABLED=1 (the PR 1 switch) still
 * means `off` and wins over PROBE_MODE.
 */
export function getProbeMode(env: NodeJS.ProcessEnv = process.env): ProbeMode {
  if (env.PROBE_SHADOW_DISABLED === '1') return 'off';
  const raw = (env.PROBE_MODE ?? 'shadow').trim().toLowerCase();
  return raw === 'off' || raw === 'enforce' ? raw : 'shadow';
}

/** True unless the observer is off. Observing is harmless in every other mode. */
export const isProbeObserverEnabled = (): boolean => getProbeMode() !== 'off';

const KNOWN_REASONS: readonly ProbeReason[] = ['user_exact', 'user_similar', 'global_exact'];

/**
 * Which flag reasons may hold an upload in `enforce` mode. Default `user_exact` only: one account
 * submitting 3 or more metadata-only variants of one body is the highest-precision signal. When
 * PROBE_ENFORCE_REASONS is set, unknown names are dropped, so a typo enforces less, never more.
 */
export function getEnforcedReasons(env: NodeJS.ProcessEnv = process.env): ReadonlySet<ProbeReason> {
  const raw = env.PROBE_ENFORCE_REASONS;
  if (raw === undefined) return new Set<ProbeReason>(['user_exact']);
  return new Set(
    raw
      .split(',')
      .map((part) => part.trim())
      .filter((part): part is ProbeReason => (KNOWN_REASONS as readonly string[]).includes(part)),
  );
}

/** Why an upload was held: stored with the result so an admin can see it. Never shown to customers. */
export interface ProbeHoldInfo {
  reason: ProbeReason;
  userExact: number;
  userSimilar: number;
  globalExact: number;
}

/**
 * The enforcement decision. Null (no hold) unless the mode is `enforce`, the upload was flagged,
 * and its reason is enforced. A null assessment (observer off, failed or out of time) is never a hold.
 */
export function probeHoldFor(
  assessment: ProbeAssessment | null,
  env: NodeJS.ProcessEnv = process.env,
): ProbeHoldInfo | null {
  if (!assessment?.flagged || assessment.reason === null) return null;
  if (getProbeMode(env) !== 'enforce') return null;
  if (!getEnforcedReasons(env).has(assessment.reason)) return null;
  return {
    reason: assessment.reason,
    userExact: assessment.userExact,
    userSimilar: assessment.userSimilar,
    globalExact: assessment.globalExact,
  };
}

/** The observation itself. Never throws. */
async function observeCore(input: ProbeObservationInput, store: ProbeStore): Promise<ProbeAssessment | null> {
  try {
    const fingerprint = computeBodyFingerprint(input.binary);
    if (fingerprint.bodyKey === '') return null;

    const history = await store.recent(input.userId);
    const alreadySeen = history.some((e) => e.h === input.documentHash);
    const globalExact = await store.noteGlobal(fingerprint.bodyKey, input.documentHash);
    const assessment = assessAgainstHistory({ documentHash: input.documentHash, fingerprint }, history, globalExact);

    if (!alreadySeen) {
      await store.remember(input.userId, { h: input.documentHash, k: fingerprint.bodyKey, s: fingerprint.streamHashes });
    }

    const detail = {
      probeShadow: {
        userId: input.userId,
        ipHash: input.ipHash,
        documentHash: input.documentHash.slice(0, 16),
        bodyKey: fingerprint.bodyKey.slice(0, 12),
        userExact: assessment.userExact,
        userSimilar: assessment.userSimilar,
        globalExact: assessment.globalExact,
        reason: assessment.reason,
        threshold: PROBE_FLAG_THRESHOLD,
      },
    };
    if (assessment.flagged) {
      logger.warn(detail, '[ProbeShadow] body family reached the flag threshold (shadow mode: no action taken)');
    } else if (assessment.userSimilar >= 2 || assessment.globalExact >= 2) {
      logger.info(detail, '[ProbeShadow] body family observed below threshold');
    }
    return assessment;
  } catch (err) {
    logger.debug({ err }, '[ProbeShadow] observation failed (ignored)');
    return null;
  }
}

/** Longest the request path will wait for the observer before moving on. */
export const SHADOW_BUDGET_MS = 750;

/**
 * Observe one upload. Never throws, never changes the caller's behaviour by itself (the caller
 * decides what to do with the assessment, see `probeHoldFor`), and never holds the request longer
 * than `budgetMs` (the shared Redis client has no per-command timeout, so
 * a stalled connection must not be able to slow a verification). Returns the assessment for tests
 * and logging, or null when disabled, bodiless, failed, or out of time; the work still finishes in
 * the background after a timeout.
 */
export async function observeProbe(
  input: ProbeObservationInput,
  store: ProbeStore = getProbeStore(),
  budgetMs: number = SHADOW_BUDGET_MS,
): Promise<ProbeAssessment | null> {
  if (!isProbeObserverEnabled()) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([observeCore(input, store), budget]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
