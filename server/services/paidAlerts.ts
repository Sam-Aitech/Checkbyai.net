/**
 * Paid alerts: the one automated sender for every paid tier.
 *
 * Each run finds changes that are due, claims them by inserting notification_log rows (the
 * unique index on customer + change + channel makes the insert itself the lock), then sends
 * one email and one text per customer. A repeated or concurrent run finds nothing left to
 * claim. Failed emails retry under the same Resend idempotency key; a text whose outcome is
 * unknown is never repeated, because the SMS provider cannot deduplicate it.
 *
 * WhatsApp is deliberately absent until Twilio and an approved message template exist.
 */
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  companyWatches,
  DEFAULT_NOTIF_PREFS,
  notificationLog,
  notificationPreferences,
  sponsorCanonical,
  sponsorChanges,
  sponsorWatches,
  users,
  type NotifEventType,
  type NotifPrefs,
} from "@shared/schema";
import { getTierConfig, isPaidTier, resolveTier, TIER_CONFIGS, type PlanTier } from "@shared/planTiers";
import { db } from "../db";
import { storage } from "../storage";
import { sendAdminAlert } from "../utils/adminAlert";
import { isEmailConfigured } from "../utils/emailTransport";
import { logger } from "../utils/logger";
import { decryptPhone } from "../utils/phoneCrypto";
import { sendEmailReliably } from "../utils/resilientEmail";
import { renderConsolidatedEmail } from "./consolidatedNotificationEngine";
import { sendSMS } from "./messaging";

const log = logger.child({ module: "PaidAlerts" });

const FROM = "Sponsor Monitor <alerts@checkbyai.net>";
const HOUR_MS = 60 * 60 * 1000;
/** Older changes are never sent, so an outage cannot turn into a flood of stale alerts. */
const MAX_AGE_MS = 4 * 24 * HOUR_MS;
const MAX_ATTEMPTS = 3;
/** A row still "sending" after this long belongs to a run that died. */
const STALE_CLAIM_MS = 10 * 60 * 1000;
/** Resend remembers idempotency keys for 24 hours; stop retrying just inside that. */
const RETRY_LIMIT_MS = 23 * HOUR_MS;

/** Every hour any tier is delivered. Used for the timers and mirrored in the GitHub workflow. */
export const PAID_ALERT_CRON = "0 7,8,18,19 * * *";

type AlertChannel = "email" | "sms";

/** Preference that governs each change. Types not listed here are never alerted. */
const EVENT_FOR_CHANGE: Partial<Record<string, NotifEventType>> = {
  REMOVED_REVOKED: "licence_revoked",
  DOWNGRADED: "rating_downgraded",
  RE_ACTIVATED: "licence_reinstated",
  UPGRADED: "rating_upgraded",
  ROUTE_CHANGE: "route_added",
};

export interface Candidate {
  userId: string;
  subscriptionStatus: string | null;
  notifPrefs: NotifPrefs | null;
  email: string | null;
  emailEnabled: boolean;
  smsEnabled: boolean;
  smsVerified: boolean;
  smsNumber: string | null;
  changeId: number;
  organisationName: string;
  changeType: string;
  previousValue: string | null;
  newValue: string | null;
  route: string | null;
  detectedAt: Date;
  /** The separate "licence is back" email already told this customer. */
  reactivationEmailed: boolean;
  loggedChannels: string[];
}

export interface AlertStore {
  findCandidates(now: Date, startDate: Date): Promise<Candidate[]>;
  /** Claims the changes for one customer and channel; returns the IDs this caller won. */
  claimNew(batch: { batchId: string; userId: string; channel: AlertChannel; changeIds: number[]; now: Date }): Promise<number[]>;
  findRetries(now: Date): Promise<string[]>;
  claimRetry(batchId: string, now: Date): Promise<{ userId: string; channel: AlertChannel; attempts: number; changeIds: number[] } | null>;
  finish(batchId: string, status: "sent" | "retry" | "failed" | "unknown"): Promise<void>;
  /** Closes claims that can no longer be retried safely; returns how many there were. */
  abandonStale(now: Date): Promise<number>;
}

export interface AlertDeps {
  store: AlertStore;
  isPaused(): Promise<boolean>;
  emailReady(): Promise<boolean>;
  smsReady(): boolean;
  sendEmail(to: string, mail: { subject: string; html: string }, idempotencyKey: string): Promise<boolean>;
  sendText(encryptedNumber: string, text: string): Promise<"sent" | "failed" | "unknown">;
  alertAdmin(message: string): Promise<void>;
}

export interface AlertRunResult {
  status: "ok" | "dry_run" | "paused" | "no_start_date";
  planned: Record<AlertChannel, number>;
  sent: Record<AlertChannel, number>;
  failed: number;
  unknown: number;
  changeIds: number[];
}

// ── Rules ─────────────────────────────────────────────────────────────────────

function deliveryHours(tier: PlanTier): number[] {
  if (tier === "alert_pass") return [8];
  if (tier === "starter") return [18];
  return [7, 19];
}

/** First delivery time for this tier after the change was detected. */
export function dueAt(tier: PlanTier, detectedAt: Date): Date {
  for (let day = 0; ; day++) {
    for (const hour of deliveryHours(tier)) {
      const slot = new Date(detectedAt);
      slot.setUTCDate(slot.getUTCDate() + day);
      slot.setUTCHours(hour, 0, 0, 0);
      if (slot > detectedAt) return slot;
    }
  }
}

export function channelsFor(c: Candidate): AlertChannel[] {
  const event = EVENT_FOR_CHANGE[c.changeType];
  if (!event || !isPaidTier(c.subscriptionStatus)) return [];
  // Back from a one-day absence we never reported: "has returned" would only confuse.
  if (c.changeType === "RE_ACTIVATED" && c.previousValue === "GRACE_PERIOD") return [];

  const pref = c.notifPrefs?.[event] ?? DEFAULT_NOTIF_PREFS[event];
  if (!pref.enabled) return [];
  const allowed = getTierConfig(c.subscriptionStatus).channels;

  const channels: AlertChannel[] = [];
  if (allowed.includes("email") && c.emailEnabled && c.email && pref.channels.email && !c.reactivationEmailed) channels.push("email");
  if (allowed.includes("sms") && c.smsEnabled && c.smsVerified && c.smsNumber && pref.channels.sms) channels.push("sms");
  return channels;
}

const TEXT_LABEL: Partial<Record<string, string>> = {
  DOWNGRADED: "rating downgraded",
  RE_ACTIVATED: "back on the register",
  UPGRADED: "rating upgraded",
  ROUTE_CHANGE: "route changed",
};
const shortName = (name: string) => (name.length > 40 ? `${name.slice(0, 37)}...` : name);
const TEXT_LINK = "checkbyai.net/sponsor-monitor";

export function alertText(changes: Candidate[]): string {
  if (changes.length === 1) {
    const [c] = changes;
    if (c.changeType === "REMOVED_REVOKED") {
      const route = c.route ? ` for ${shortName(c.route)}` : "";
      return `CheckByAI: ${shortName(c.organisationName)} is no longer on the UK sponsor register${route}. Check GOV.UK and consider immigration advice. ${TEXT_LINK}`;
    }
    return `CheckByAI: ${shortName(c.organisationName)}: ${TEXT_LABEL[c.changeType] ?? "register entry changed"}. ${TEXT_LINK}`;
  }
  const listed = changes.slice(0, 3).map((c) =>
    `${shortName(c.organisationName)} (${c.changeType === "REMOVED_REVOKED" ? "removed" : TEXT_LABEL[c.changeType] ?? "changed"})`);
  const more = changes.length > 3 ? ` and ${changes.length - 3} more` : "";
  return `CheckByAI: ${changes.length} changes on your watch list: ${listed.join(", ")}${more}. ${TEXT_LINK}`;
}

/** Unset or invalid means "not switched on yet": nothing is sent. */
function startDate(): Date | null {
  const raw = process.env.ALERTS_START_DATE?.trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const dryRunForced = (): boolean => ["true", "1"].includes((process.env.ALERTS_DRY_RUN ?? "").trim().toLowerCase());

// ── Run ───────────────────────────────────────────────────────────────────────

export async function runPaidAlerts(
  options: { now?: Date; dryRun?: boolean } = {},
  deps: AlertDeps = defaultDeps,
): Promise<AlertRunResult> {
  const now = options.now ?? new Date();
  const result: AlertRunResult = {
    status: "ok", planned: { email: 0, sms: 0 }, sent: { email: 0, sms: 0 }, failed: 0, unknown: 0, changeIds: [],
  };

  const start = startDate();
  if (!start) {
    log.error("ALERTS_START_DATE is not set to a valid date; no paid alerts will be sent.");
    return { ...result, status: "no_start_date" };
  }
  if (await deps.isPaused()) {
    log.warn("Notifications are paused by an admin; no paid alerts will be sent.");
    return { ...result, status: "paused" };
  }

  const ready: Record<AlertChannel, boolean> = { email: await deps.emailReady(), sms: deps.smsReady() };
  const candidates = await deps.store.findCandidates(now, start);
  const byKey = new Map(candidates.map((c) => [`${c.userId}:${c.changeId}`, c]));

  // One batch per customer and channel.
  const batches = new Map<string, { userId: string; channel: AlertChannel; changeIds: number[] }>();
  const notReady = new Set<AlertChannel>();
  for (const c of byKey.values()) {
    if (dueAt(resolveTier(c.subscriptionStatus), c.detectedAt) > now) continue;
    for (const channel of channelsFor(c)) {
      if (c.loggedChannels.includes(channel)) continue;
      if (!ready[channel]) { notReady.add(channel); continue; }
      const key = `${c.userId}:${channel}`;
      const batch = batches.get(key) ?? { userId: c.userId, channel, changeIds: [] };
      batch.changeIds.push(c.changeId);
      batches.set(key, batch);
    }
  }
  for (const { channel, changeIds } of batches.values()) {
    result.planned[channel]++;
    result.changeIds.push(...changeIds);
  }
  result.changeIds = [...new Set(result.changeIds)].sort((a, b) => a - b);
  if (notReady.size > 0) log.error({ channels: [...notReady] }, "Alerts are waiting on a channel with no provider configured.");

  if (options.dryRun || dryRunForced()) {
    log.info({ planned: result.planned, changeIds: result.changeIds }, "Paid alerts dry run; nothing was sent or saved.");
    return { ...result, status: "dry_run" };
  }

  const deliver = async (batchId: string, userId: string, channel: AlertChannel, changeIds: number[], attempts: number) => {
    const changes = [...changeIds].sort((a, b) => a - b)
      .map((id) => byKey.get(`${userId}:${id}`))
      .filter((c): c is Candidate => c !== undefined && channelsFor(c).includes(channel));
    let outcome: "sent" | "failed" | "unknown" = "failed";
    if (changes.length > 0) {
      try {
        outcome = channel === "sms"
          ? await deps.sendText(changes[0].smsNumber!, alertText(changes))
          : (await deps.sendEmail(changes[0].email!, renderConsolidatedEmail(changes), batchId)) ? "sent" : "failed";
      } catch (err) {
        // An email can be repeated safely under its key; a text cannot.
        outcome = channel === "sms" ? "unknown" : "failed";
        log.error({ err, batchId, channel }, "Paid alert send threw.");
      }
    }
    if (outcome === "sent") result.sent[channel]++;
    else result[outcome]++;
    const retryable = outcome === "failed" && attempts < MAX_ATTEMPTS && changes.length > 0;
    await deps.store.finish(batchId, retryable ? "retry" : outcome);
  };

  result.unknown += await deps.store.abandonStale(now);

  for (const batchId of await deps.store.findRetries(now)) {
    try {
      const claimed = await deps.store.claimRetry(batchId, now);
      if (claimed) await deliver(batchId, claimed.userId, claimed.channel, claimed.changeIds, claimed.attempts);
    } catch (err) {
      result.failed++;
      log.error({ err, batchId }, "Paid alert retry failed.");
    }
  }
  for (const batch of batches.values()) {
    const batchId = randomUUID();
    try {
      const won = await deps.store.claimNew({ ...batch, batchId, now });
      if (won.length > 0) await deliver(batchId, batch.userId, batch.channel, won, 1);
    } catch (err) {
      result.failed++;
      log.error({ err, batchId }, "Paid alert batch failed.");
    }
  }

  const { changeIds: _ids, ...summary } = result;
  log.info(summary, "Paid alerts run finished.");
  if (result.failed + result.unknown > 0) {
    await deps.alertAdmin(`${result.failed} failed and ${result.unknown} with an unknown outcome.`)
      .catch((err) => log.warn({ err }, "Could not send the paid alerts admin notice."));
  }
  return result;
}

// ── Postgres store ────────────────────────────────────────────────────────────

const PAID_STATUSES = (Object.keys(TIER_CONFIGS) as PlanTier[]).filter((tier) => isPaidTier(tier));
const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

function retryWhere(now: Date) {
  return and(
    gte(notificationLog.claimedAt, ago(now, RETRY_LIMIT_MS)),
    or(
      eq(notificationLog.status, "retry"),
      and(
        eq(notificationLog.status, "sending"),
        eq(notificationLog.channel, "email"),
        sql`${notificationLog.claimedAt} < ${ago(now, STALE_CLAIM_MS)}`,
      ),
    ),
  );
}

export const pgAlertStore: AlertStore = {
  async findCandidates(now, start) {
    const oldest = new Date(Math.max(start.getTime(), now.getTime() - MAX_AGE_MS));
    const rows = await db
      .select({
        userId: users.id,
        subscriptionStatus: users.subscriptionStatus,
        notifPrefs: users.notifPrefs,
        userEmail: users.email,
        prefEmail: notificationPreferences.email,
        emailEnabled: notificationPreferences.emailEnabled,
        smsEnabled: notificationPreferences.smsEnabled,
        smsVerified: notificationPreferences.smsVerified,
        smsNumber: notificationPreferences.smsNumber,
        changeId: sponsorChanges.id,
        organisationName: sponsorChanges.organisationName,
        changeType: sponsorChanges.changeType,
        previousValue: sponsorChanges.previousValue,
        newValue: sponsorChanges.newValue,
        detectedAt: sponsorChanges.detectedAt,
        route: sponsorCanonical.route,
        reactivationEmailed: sql<boolean>`(${sponsorChanges.changeType} = 'RE_ACTIVATED' AND EXISTS (
          SELECT 1 FROM ${sponsorWatches} sw WHERE sw.user_id = ${users.id}
            AND LOWER(sw.company_name) = LOWER(${sponsorChanges.organisationName})
            AND sw.status = 'notified' AND sw.notified_at >= ${sponsorChanges.detectedAt} - INTERVAL '1 hour'))`,
        loggedChannels: sql<string[]>`ARRAY(SELECT nl.channel::text FROM ${notificationLog} nl
          WHERE nl.user_id = ${users.id} AND nl.change_id = ${sponsorChanges.id} AND nl.batch_id IS NOT NULL)`,
      })
      .from(companyWatches)
      .innerJoin(sponsorChanges, eq(companyWatches.fingerprint, sponsorChanges.fingerprint))
      .innerJoin(users, eq(companyWatches.userId, users.id))
      .leftJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
      .leftJoin(sponsorCanonical, eq(sponsorCanonical.fingerprint, sponsorChanges.fingerprint))
      .where(and(
        eq(companyWatches.isActive, true),
        inArray(users.subscriptionStatus, PAID_STATUSES),
        sql`${users.isRestricted} IS NOT TRUE`,
        isNull(users.deletedAt),
        eq(sponsorChanges.isTest, false),
        inArray(sponsorChanges.changeType, Object.keys(EVENT_FOR_CHANGE)),
        gte(sponsorChanges.detectedAt, oldest),
        // Reactivating a watch restarts created_at, so nothing from an inactive period is sent.
        sql`${sponsorChanges.detectedAt} >= ${companyWatches.createdAt}`,
      ))
      .orderBy(sponsorChanges.id);
    return rows.map(({ userEmail, prefEmail, ...r }) => ({
      ...r,
      notifPrefs: r.notifPrefs as NotifPrefs | null,
      email: prefEmail ?? userEmail,
      emailEnabled: r.emailEnabled ?? true,
      smsEnabled: r.smsEnabled ?? false,
      smsVerified: r.smsVerified ?? false,
      detectedAt: r.detectedAt!,
    }));
  },

  async claimNew({ batchId, userId, channel, changeIds, now }) {
    const rows = await db.insert(notificationLog)
      .values(changeIds.map((changeId) => ({
        userId, changeId, channel, status: "sending", batchId, attempts: 1, claimedAt: now,
      })))
      .onConflictDoNothing()
      .returning({ changeId: notificationLog.changeId });
    return rows.map((r) => r.changeId);
  },

  async findRetries(now) {
    const rows = await db.selectDistinct({ batchId: notificationLog.batchId }).from(notificationLog).where(retryWhere(now));
    return rows.map((r) => r.batchId).filter((id): id is string => id !== null);
  },

  async claimRetry(batchId, now) {
    const rows = await db.update(notificationLog)
      .set({ status: "sending", claimedAt: now, attempts: sql`${notificationLog.attempts} + 1` })
      .where(and(eq(notificationLog.batchId, batchId), retryWhere(now)))
      .returning({
        userId: notificationLog.userId, channel: notificationLog.channel,
        attempts: notificationLog.attempts, changeId: notificationLog.changeId,
      });
    if (rows.length === 0) return null;
    return {
      userId: rows[0].userId, channel: rows[0].channel as AlertChannel,
      attempts: rows[0].attempts, changeIds: rows.map((r) => r.changeId),
    };
  },

  async finish(batchId, status) {
    await db.update(notificationLog)
      .set({ status, ...(status === "sent" ? { sentAt: new Date() } : {}) })
      .where(eq(notificationLog.batchId, batchId));
  },

  async abandonStale(now) {
    const rows = await db.update(notificationLog)
      .set({ status: "unknown", errorDetails: "The run stopped before the outcome was recorded; not repeated" })
      .where(and(
        inArray(notificationLog.status, ["sending", "retry"]),
        sql`${notificationLog.batchId} IS NOT NULL`,
        or(
          sql`${notificationLog.claimedAt} < ${ago(now, RETRY_LIMIT_MS)}`,
          and(
            eq(notificationLog.status, "sending"),
            eq(notificationLog.channel, "sms"),
            sql`${notificationLog.claimedAt} < ${ago(now, STALE_CLAIM_MS)}`,
          ),
        ),
      ))
      .returning({ batchId: notificationLog.batchId });
    return new Set(rows.map((r) => r.batchId)).size;
  },
};

// ── Providers ─────────────────────────────────────────────────────────────────

const defaultDeps: AlertDeps = {
  store: pgAlertStore,
  isPaused: async () => (await storage.getSystemSetting("notifications_paused")) === "true",
  emailReady: isEmailConfigured,
  smsReady: () => Boolean(process.env.BREVO_API_KEY),
  sendEmail: (to, { subject, html }, key) =>
    sendEmailReliably({ from: FROM, to: [to], subject, html }, "[PaidAlerts]", key),
  async sendText(encryptedNumber, text) {
    const phone = decryptPhone(encryptedNumber);
    if (!phone.startsWith("+")) return "failed"; // could not be decrypted
    const sent = await sendSMS(phone, text);
    if (sent.success) return "sent";
    // Only an explicit rejection proves the text was not sent.
    return /^Brevo SMS API 4\d\d/.test(sent.error ?? "") ? "failed" : "unknown";
  },
  alertAdmin: async (message) => {
    await sendAdminAlert(
      "ALERT: Some paid customer alerts were not delivered",
      `<p>${message}</p><p>Check notification_log for rows with status retry, failed or unknown.</p>`,
      undefined,
      { dedupeKey: "paid-alerts-undelivered" },
    );
  },
};
