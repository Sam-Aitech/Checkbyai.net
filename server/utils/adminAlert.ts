import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { getRedis } from "./redisClient";
import { logger } from "../utils/logger";
import { sendEmailRequest } from "./emailTransport";

const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000;
const localClaims = new Map<string, { token: string; expiresAt: number }>();
let lastPrunedAt = 0;

export interface AdminAlertOptions {
  /** Stable, non-PII incident category used to group repeat alerts. */
  dedupeKey?: string;
  cooldownMs?: number;
}

interface AlertClaim {
  key: string;
  token: string;
  redis?: ReturnType<typeof getRedis>;
  backend: "database" | "redis" | "local";
}

async function claimAlert(key: string, cooldownMs: number): Promise<AlertClaim | null> {
  const token = randomUUID();
  try {
    const now = Date.now();
    if (now - lastPrunedAt >= 24 * 60 * 60 * 1000) {
      lastPrunedAt = now;
      void db.execute(sql`DELETE FROM admin_alert_dedup WHERE claimed_at < now() - interval '30 days'`)
        .catch((err) => logger.warn({ err }, "[adminAlert] Failed to prune expired cooldown records"));
    }
    const result = await db.execute(sql`
      INSERT INTO admin_alert_dedup (incident_key, claim_token, claimed_at)
      VALUES (${key}, ${token}, now())
      ON CONFLICT (incident_key) DO UPDATE
        SET claim_token = EXCLUDED.claim_token, claimed_at = now()
        WHERE admin_alert_dedup.claimed_at < now() - make_interval(secs => ${cooldownMs / 1000})
      RETURNING incident_key
    `);
    return ((result as { rows?: unknown[] }).rows ?? []).length > 0
      ? { key, token, backend: "database" }
      : null;
  } catch (err) {
    logger.warn({ err }, "[adminAlert] Database cooldown unavailable; falling back to Redis/local cooldown");
  }

  const redisKey = `idem:admin-alert:${key}`;
  const redis = getRedis();
  const ttlSeconds = Math.max(1, Math.ceil(cooldownMs / 1000));
  if (redis) {
    try {
      const claimed = await redis.set(redisKey, token, "EX", ttlSeconds, "NX");
      return claimed === "OK" ? { key: redisKey, token, redis, backend: "redis" } : null;
    } catch (err) {
      logger.warn({ err }, "[adminAlert] Redis deduplication unavailable; using process-local cooldown");
    }
  }
  const now = Date.now();
  for (const [existingKey, existing] of localClaims) {
    if (existing.expiresAt <= now) localClaims.delete(existingKey);
  }
  const existing = localClaims.get(key);
  if (existing && existing.expiresAt > now) return null;
  localClaims.set(key, { token, expiresAt: now + cooldownMs });
  return { key, token, backend: "local" };
}

async function releaseAlertClaim(claim: AlertClaim): Promise<void> {
  if (claim.backend === "database") {
    try {
      await db.execute(sql`
        DELETE FROM admin_alert_dedup
        WHERE incident_key = ${claim.key} AND claim_token = ${claim.token}
      `);
    } catch (err) {
      logger.warn({ err }, "[adminAlert] Failed to release database cooldown claim after send failure");
    }
    return;
  }
  if (claim.backend === "local") {
    if (localClaims.get(claim.key)?.token === claim.token) localClaims.delete(claim.key);
    return;
  }
  try {
    await claim.redis?.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      claim.key,
      claim.token,
    );
  } catch {
    // The Redis TTL bounds any stale claim after a failed provider send.
  }
}

/**
 * Shared admin email alert utility.
 *
 * Repeated operational alerts are coalesced for a short cooldown. A failed
 * provider send releases the claim, so later attempts can retry.
 *
 * Uses the configured email transport and ADMIN_EMAIL.
 * Silently no-ops if either is missing (safe to call from any context).
 */
export async function sendAdminAlert(
  subject: string,
  bodyHtml: string,
  from = "Sponsor Monitor <alerts@checkbyai.net>",
  options: AdminAlertOptions = {},
): Promise<void> {
  const adminEmail = process.env.ADMIN_EMAIL;

  if (!adminEmail) {
    logger.warn({ err: subject }, "[adminAlert] ADMIN_EMAIL not configured — alert skipped:");
    return;
  }

  const cooldownMs = Math.max(1_000, options.cooldownMs ?? DEFAULT_COOLDOWN_MS);
  const incident = (options.dedupeKey ?? subject).trim().toLowerCase().replace(/\s+/g, " ");
  const claimKey = createHash("sha256").update(incident).digest("hex");
  const claim = await claimAlert(claimKey, cooldownMs);
  if (!claim) {
    logger.info({ subject }, "[adminAlert] Repeated admin alert suppressed during cooldown");
    return;
  }

  try {
    const response = await sendEmailRequest(
      { from, to: [adminEmail], subject, html: bodyHtml },
      `admin-${claim.token}`,
    );

    if (!response.ok) {
      logger.error({ err: await response.text() }, "[adminAlert] Resend API returned error:");
      await releaseAlertClaim(claim);
    }
  } catch (err) {
    logger.error({ err }, "[adminAlert] Failed to send alert:");
    await releaseAlertClaim(claim);
  }
}
