/**
 * Probe-family detector tests (shadow & enforce modes).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as crypto from 'node:crypto';

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), debug: vi.fn() }));
vi.mock('../../utils/logger', () => ({ logger: log }));
vi.mock('../../utils/redisClient', () => ({ getRedis: () => null }));

import { genuinePdfBinary, FIXTURE_PRODUCER, FIXTURE_ISO_DATE } from './fixtures/cosFixtures';
import {
  MemoryProbeStore,
  PROBE_FLAG_THRESHOLD,
  PROBE_USER_HISTORY,
  PROBE_WINDOW_SECONDS,
  assessAgainstHistory,
  getEnforcedReasons,
  getProbeMode,
  getProbeStore,
  observeProbe,
  probeHoldFor,
  type ProbeAssessment,
  type ProbeStore,
} from '../probeDetector';
import { computeBodyFingerprint } from '../probeFamily';

const hashOf = (binary: string): string =>
  crypto.createHash('sha256').update(Buffer.from(binary, 'binary')).digest('hex');
const seed = genuinePdfBinary();

/** Deterministic metadata-only edits that preserve PDF body streams. */
function metadataVariant(tag: string): string {
  switch (tag) {
    case 'xmp-edit':
      return seed.replace(`<dc:language><rdf:Bag><rdf:li>en-GB</rdf:li></rdf:Bag></dc:language>`, `<dc:language>en-US</dc:language>`);
    case 'producer-edit':
      return seed.split(FIXTURE_PRODUCER).join('iLovePDF');
    case 'date-edit':
      return seed.replace(`<xmp:MetadataDate>${FIXTURE_ISO_DATE}</xmp:MetadataDate>`, `<xmp:MetadataDate>2025-08-09T10:00:00Z</xmp:MetadataDate>`);
    case 'title-edit':
      return seed.replace('/Title (Sample Verification Document)', '/Title (Edited Title Variant)');
    case 'xmp-strip':
      return seed.replace(/<\?xpacket[\s\S]*?\?>/g, '');
    default:
      return `${seed}% comment-${tag}\n`;
  }
}

const upload = (store: ProbeStore, userId: string, binary: string) =>
  observeProbe({ userId, documentHash: hashOf(binary), binary }, store);

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  delete process.env.PROBE_SHADOW_DISABLED;
  delete process.env.PROBE_MODE;
  delete process.env.PROBE_ENFORCE_REASONS;
});

describe('probing one body with metadata variants', () => {
  it('flags a user on the third distinct variant, not before', async () => {
    const store = new MemoryProbeStore();
    const first = await upload(store, 'u1', metadataVariant('xmp-edit'));
    const second = await upload(store, 'u1', metadataVariant('producer-edit'));
    expect(first).toMatchObject({ userExact: 1, flagged: false });
    expect(second).toMatchObject({ userExact: 2, flagged: false });
    expect(log.warn).not.toHaveBeenCalled();

    const third = await upload(store, 'u1', metadataVariant('date-edit'));
    expect(third).toMatchObject({ userExact: PROBE_FLAG_THRESHOLD, flagged: true, reason: 'user_exact' });
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('does not count the same file uploaded repeatedly', async () => {
    const store = new MemoryProbeStore();
    let last = null;
    for (let i = 0; i < 6; i++) last = await upload(store, 'u1', seed);
    expect(last).toMatchObject({ userExact: 1, flagged: false });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('catches probing spread across accounts via the global counter', async () => {
    const store = new MemoryProbeStore();
    await upload(store, 'a', metadataVariant('xmp-edit'));
    await upload(store, 'b', metadataVariant('xmp-strip'));
    const third = await upload(store, 'c', metadataVariant('title-edit'));
    expect(third).toMatchObject({ userExact: 1, globalExact: 3, flagged: true, reason: 'global_exact' });
  });

  it('never flags a user uploading different documents', async () => {
    const store = new MemoryProbeStore();
    for (let i = 0; i < 8; i++) {
      const distinct = seed.replace(/stream\n[\s\S]*?\nendstream/g, (m, idx) =>
        `stream\nBT /F1 12 Tf (distinct-doc-${i}-${idx}) Tj ET\nendstream`,
      );
      const a = await upload(store, 'u1', distinct);
      expect(a?.flagged ?? false).toBe(false);
    }
  });

  it('forgets uploads after the 7-day window', async () => {
    let now = 1_000_000;
    const store = new MemoryProbeStore(() => now);
    await upload(store, 'u1', metadataVariant('xmp-edit'));
    await upload(store, 'u1', metadataVariant('producer-edit'));
    now += (PROBE_WINDOW_SECONDS + 1) * 1000;
    const later = await upload(store, 'u1', metadataVariant('date-edit'));
    expect(later).toMatchObject({ userExact: 1, globalExact: 1, flagged: false });
  });

  it('caps remembered uploads per user', async () => {
    const store = new MemoryProbeStore();
    for (let i = 0; i < PROBE_USER_HISTORY + 10; i++) {
      await store.remember('u1', { h: `hash-${i}`, k: `key-${i}`, s: [] });
    }
    expect(await store.recent('u1')).toHaveLength(PROBE_USER_HISTORY);
  });
});

describe('assessAgainstHistory', () => {
  it('counts only entries related to the current body', () => {
    const fingerprint = computeBodyFingerprint(seed);
    const related = { h: 'h1', k: fingerprint.bodyKey, s: fingerprint.streamHashes };
    const unrelated = { h: 'h2', k: 'different', s: ['x1', 'x2', 'x3', 'x4'] };
    const out = assessAgainstHistory({ documentHash: 'now', fingerprint }, [related, unrelated], 1);
    expect(out).toMatchObject({ userExact: 2, userSimilar: 2, globalExact: 1, flagged: false });
  });
});

describe('shadow-mode safety', () => {
  it('does nothing when disabled', async () => {
    process.env.PROBE_SHADOW_DISABLED = '1';
    const store = new MemoryProbeStore();
    expect(await upload(store, 'u1', seed)).toBeNull();
    expect(await store.recent('u1')).toEqual([]);
  });

  it('never throws when the store fails', async () => {
    const broken: ProbeStore = {
      recent: () => Promise.reject(new Error('redis down')),
      remember: () => Promise.reject(new Error('redis down')),
      noteGlobal: () => Promise.reject(new Error('redis down')),
    };
    await expect(upload(broken, 'u1', seed)).resolves.toBeNull();
    expect(log.debug).toHaveBeenCalled();
  });

  it('stops waiting after its time budget when the store hangs', async () => {
    const hung: ProbeStore = {
      recent: () => new Promise(() => undefined),
      remember: () => new Promise(() => undefined),
      noteGlobal: () => new Promise(() => undefined),
    };
    const started = Date.now();
    const out = await observeProbe({ userId: 'u1', documentHash: hashOf(seed), binary: seed }, hung, 30);
    expect(out).toBeNull();
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('ignores files with no body streams', async () => {
    const store = new MemoryProbeStore();
    expect(await observeProbe({ userId: 'u1', documentHash: 'h', binary: 'not a pdf' }, store)).toBeNull();
    expect(await store.recent('u1')).toEqual([]);
  });

  it('logs hashes truncated and the hashed IP only, never file content', async () => {
    const store = new MemoryProbeStore();
    for (const op of ['xmp-edit', 'producer-edit', 'date-edit']) {
      const binary = metadataVariant(op);
      await observeProbe({ userId: 'u1', documentHash: hashOf(binary), binary, ipHash: 'iphash' }, store);
    }
    const [detail] = log.warn.mock.calls[0];
    expect(detail.probeShadow.documentHash).toHaveLength(16);
    expect(detail.probeShadow.ipHash).toBe('iphash');
    expect(JSON.stringify(detail)).not.toContain('Sample Verification');
  });

  it('falls back to the in-memory store when Redis is absent', () => {
    expect(getProbeStore()).toBeInstanceOf(MemoryProbeStore);
  });
});

describe('probe mode', () => {
  it('defaults to shadow and treats anything unrecognised as shadow, never enforce', () => {
    expect(getProbeMode({})).toBe('shadow');
    for (const typo of ['enforced', 'ENFORCING', 'on', 'true', '', 'shadow ']) {
      expect(getProbeMode({ PROBE_MODE: typo }), typo).toBe('shadow');
    }
  });

  it('accepts off and enforce, ignoring case and spaces', () => {
    expect(getProbeMode({ PROBE_MODE: 'enforce' })).toBe('enforce');
    expect(getProbeMode({ PROBE_MODE: ' Enforce ' })).toBe('enforce');
    expect(getProbeMode({ PROBE_MODE: 'off' })).toBe('off');
  });

  it('keeps the PR 1 kill switch winning over everything', () => {
    expect(getProbeMode({ PROBE_SHADOW_DISABLED: '1', PROBE_MODE: 'enforce' })).toBe('off');
  });
});

describe('enforced reasons', () => {
  it('defaults to user_exact only', () => {
    expect([...getEnforcedReasons({})]).toEqual(['user_exact']);
  });

  it('parses a list and drops unknown names, so a typo enforces less, never more', () => {
    expect([...getEnforcedReasons({ PROBE_ENFORCE_REASONS: 'user_exact, global_exact' })].sort()).toEqual(['global_exact', 'user_exact']);
    expect([...getEnforcedReasons({ PROBE_ENFORCE_REASONS: 'user_exat,everything' })]).toEqual([]);
    expect([...getEnforcedReasons({ PROBE_ENFORCE_REASONS: '' })]).toEqual([]);
  });
});

describe('probeHoldFor (the enforcement decision)', () => {
  const flagged = (reason: ProbeAssessment['reason']): ProbeAssessment => ({
    userExact: 3, userSimilar: 3, globalExact: 3, flagged: reason !== null, reason,
  });
  const enforce = { PROBE_MODE: 'enforce' };

  it('holds a user_exact flag in enforce mode and reports why', () => {
    expect(probeHoldFor(flagged('user_exact'), enforce)).toEqual({ reason: 'user_exact', userExact: 3, userSimilar: 3, globalExact: 3 });
  });

  it('never holds in shadow or off mode, even for a flagged upload', () => {
    for (const mode of [{}, { PROBE_MODE: 'shadow' }, { PROBE_MODE: 'off' }, { PROBE_SHADOW_DISABLED: '1', PROBE_MODE: 'enforce' }]) {
      expect(probeHoldFor(flagged('user_exact'), mode), JSON.stringify(mode)).toBeNull();
    }
  });

  it('only holds reasons that are enforced', () => {
    expect(probeHoldFor(flagged('user_similar'), enforce)).toBeNull();
    expect(probeHoldFor(flagged('global_exact'), enforce)).toBeNull();
    expect(probeHoldFor(flagged('global_exact'), { ...enforce, PROBE_ENFORCE_REASONS: 'global_exact' })).not.toBeNull();
  });

  it('fails open: no assessment and an unflagged assessment never hold', () => {
    expect(probeHoldFor(null, enforce)).toBeNull();
    expect(probeHoldFor(flagged(null), enforce)).toBeNull();
  });

  it('end to end: the 3rd metadata variant from one user is held, the 2nd is not', async () => {
    const store = new MemoryProbeStore();
    await upload(store, 'u1', metadataVariant('xmp-edit'));
    const second = await upload(store, 'u1', metadataVariant('producer-edit'));
    expect(probeHoldFor(second, enforce)).toBeNull();
    const third = await upload(store, 'u1', metadataVariant('date-edit'));
    expect(probeHoldFor(third, enforce)).toMatchObject({ reason: 'user_exact' });
  });
});
