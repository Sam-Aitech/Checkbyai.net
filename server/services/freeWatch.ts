/**
 * Free weekly Friday summary: email-only signups with double opt-in.
 *
 * Free watchers receive ONLY the weekly summary. They get no next-morning alerts and no
 * WhatsApp (those are Alert Pass features), and no admin email is sent for signups.
 */
import * as crypto from "crypto";
import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "../db";
import {
  companyWatches,
  freeWatchSignups,
  monitorJobRuns,
  notificationPreferences,
  sponsorCanonical,
  sponsorChanges,
  users,
} from "@shared/schema";
import { sendEmailReliably } from "../utils/resilientEmail";
import { getAppUrl } from "../utils/appUrl";
import { logger } from "../utils/logger";
import { normalizeName } from "../utils/sponsorListFetcher";
import { resolveTier } from "@shared/planTiers";

const log = logger.child({ module: "FreeWatch" });

const CONFIRM_TTL_MS = 48 * 60 * 60 * 1000;
const FROM = "CheckByAI <no-reply@checkbyai.net>";

export function normalizeSignupEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function signingKey(): string {
  const key = process.env.DIGEST_SIGNING_KEY;
  if (!key) throw new Error("DIGEST_SIGNING_KEY is required");
  return key;
}

export function unsubscribeToken(signupId: number): string {
  return crypto.createHmac("sha256", signingKey()).update(`free-watch-unsub:${signupId}`).digest("hex").slice(0, 32);
}

function verifyUnsubscribeToken(signupId: number, token: string): boolean {
  const expected = Buffer.from(unsubscribeToken(signupId));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function shell(title: string, body: string, footer: string): string {
  return `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;color:#1f2937;">
    <h1 style="font-size:20px;margin:0 0 16px;">${escapeHtml(title)}</h1>${body}
    <p style="font-size:12px;color:#6b7280;margin-top:24px;">${footer}</p></div>`;
}

const INDEPENDENCE_NOTE = "CheckByAI is independent and is not affiliated with the Home Office or UKVI.";

// ── Signup ───────────────────────────────────────────────────────────────────

/**
 * Creates (or refreshes) a pending signup and emails the confirmation link. Never throws for
 * an unknown/duplicate address, so the HTTP response cannot reveal whether the email is known.
 * Returns false only when the employer fingerprint is not on the register.
 */
export async function requestFreeWatch(emailRaw: string, fingerprint: string): Promise<boolean> {
  const email = normalizeSignupEmail(emailRaw);
  const [sponsor] = await db.select().from(sponsorCanonical).where(eq(sponsorCanonical.fingerprint, fingerprint)).limit(1);
  if (!sponsor) return false;

  const [existing] = await db.select().from(freeWatchSignups).where(eq(freeWatchSignups.email, email)).limit(1);
  // Already confirmed and active: leave it untouched (no email, same HTTP response).
  if (existing?.status === "confirmed") return true;

  const token = crypto.randomBytes(32).toString("hex");
  const values = {
    fingerprint: sponsor.fingerprint,
    organisationName: sponsor.currentName,
    status: "pending",
    confirmTokenHash: hashToken(token),
    confirmExpiresAt: new Date(Date.now() + CONFIRM_TTL_MS),
    unsubscribedAt: null,
  };
  await db.insert(freeWatchSignups).values({ email, ...values })
    .onConflictDoUpdate({ target: freeWatchSignups.email, set: values });

  const link = `${getAppUrl()}/watch/confirm?token=${token}`;
  const html = shell(
    "Confirm your free weekly Friday summary",
    `<p>Confirm to get a free weekly Friday summary of the sponsor licence status for <strong>${escapeHtml(sponsor.currentName)}</strong>.</p>
     <p><a href="${link}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">Confirm my weekly summary</a></p>
     <p>The link works for 48 hours. If you did not ask for this, ignore this email and nothing will be sent.</p>`,
    INDEPENDENCE_NOTE,
  );
  const sent = await sendEmailReliably(
    { from: FROM, to: [email], subject: "Confirm your free weekly Friday summary", html },
    "[FreeWatch:Confirm]",
  );
  if (!sent) log.warn("Confirmation email was not delivered");
  return true;
}

export interface ConfirmResult {
  organisationName: string;
  userId: string | null;
  /** False when the account must sign in the normal way (admin, restricted or removed accounts). */
  canSignIn: boolean;
}

/** Consumes a confirmation token once. Returns null for unknown, used or expired tokens. */
export async function confirmFreeWatch(token: string): Promise<ConfirmResult | null> {
  const hash = hashToken(token);
  return db.transaction(async (tx) => {
    const [claimed] = await tx.update(freeWatchSignups)
      .set({ status: "confirmed", confirmedAt: new Date(), confirmTokenHash: null, confirmExpiresAt: null })
      .where(and(
        eq(freeWatchSignups.confirmTokenHash, hash),
        eq(freeWatchSignups.status, "pending"),
        gte(freeWatchSignups.confirmExpiresAt, new Date()),
      ))
      .returning();
    if (!claimed) return null;

    let [user] = await tx.select().from(users).where(sql`lower(${users.email}) = ${claimed.email}`).limit(1);
    if (!user) {
      const id = `email_${crypto.randomUUID()}`;
      [user] = await tx.insert(users).values({
        id, email: claimed.email, authProvider: "email", isVerified: true,
      }).returning();
      await tx.insert(notificationPreferences).values({ userId: id, emailEnabled: true, email: claimed.email });
    }
    const canSignIn = user.role !== "admin" && !user.isRestricted && !user.deletedAt;
    await tx.update(freeWatchSignups).set({ userId: user.id }).where(eq(freeWatchSignups.id, claimed.id));

    // Record the employer as a watch (free tier: 1). Free tier never receives alerts (see
    // notificationDispatcher); this only lets the dashboard show the watch.
    if (canSignIn) {
      const tier = resolveTier(user.subscriptionStatus);
      if (tier === "free") {
        const active = await tx.select({ id: companyWatches.id }).from(companyWatches)
          .where(and(eq(companyWatches.userId, user.id), eq(companyWatches.isActive, true)));
        const [dupe] = await tx.select({ id: companyWatches.id }).from(companyWatches)
          .where(and(eq(companyWatches.userId, user.id), eq(companyWatches.fingerprint, claimed.fingerprint))).limit(1);
        if (!dupe && active.length < 1) {
          const [sponsor] = await tx.select().from(sponsorCanonical).where(eq(sponsorCanonical.fingerprint, claimed.fingerprint)).limit(1);
          await tx.insert(companyWatches).values({
            userId: user.id,
            organisationName: claimed.organisationName,
            organisationNameNormalized: normalizeName(claimed.organisationName),
            townCity: sponsor?.townCity ?? null,
            fingerprint: claimed.fingerprint,
            isActive: true,
          });
        }
      }
    }
    return { organisationName: claimed.organisationName, userId: canSignIn ? user.id : null, canSignIn };
  });
}

export async function unsubscribeFreeWatch(signupId: number, token: string): Promise<boolean> {
  if (!Number.isInteger(signupId) || !verifyUnsubscribeToken(signupId, token)) return false;
  await db.update(freeWatchSignups)
    .set({ status: "unsubscribed", unsubscribedAt: new Date() })
    .where(and(eq(freeWatchSignups.id, signupId), inArray(freeWatchSignups.status, ["confirmed", "pending"])));
  return true;
}

// ── Weekly Friday summary ────────────────────────────────────────────────────

function statusLabel(status: string | undefined): string {
  switch (status) {
    case "ACTIVE": case "NEWLY_GRANTED": return "Listed on the register";
    case "GRACE_PERIOD": return "Not seen on the latest register check (under review)";
    case "REMOVED_REVOKED": return "No longer seen on the register";
    default: return "Status unavailable";
  }
}

export interface WeeklySummaryInput {
  signupId: number;
  organisationName: string;
  fingerprint: string;
  status: string | undefined;
  lastChecked: string | null;
  weeklyRemovals: number;
  changes: Array<{ changeType: string; detectedAt: Date | null }>;
}

export function buildWeeklySummaryEmail(input: WeeklySummaryInput): { subject: string; html: string } {
  const base = getAppUrl();
  const upgrade = `${base}/alert-pass/checkout?from=weekly_email&billing=yearly&company=${encodeURIComponent(input.organisationName)}`;
  const unsub = `${base}/watch/unsubscribe?id=${input.signupId}&t=${unsubscribeToken(input.signupId)}`;
  const removed = input.changes.some((c) => c.changeType === "REMOVED_REVOKED");
  const notice = input.changes.length
    ? `<div style="background:#fef3c7;border:1px solid #f59e0b;padding:12px;border-radius:8px;margin-bottom:16px;">
        <strong>Status change this week:</strong> ${removed ? "this employer is no longer seen on the register." : "the register entry for this employer changed."}
      </div>`
    : "";
  const body = `${notice}
    <table style="width:100%;border-collapse:collapse;font-size:14px;">
      <tr><td style="padding:8px 0;color:#6b7280;">Employer</td><td><strong>${escapeHtml(input.organisationName)}</strong></td></tr>
      <tr><td style="padding:8px 0;color:#6b7280;">Current register status</td><td>${escapeHtml(statusLabel(input.status))}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280;">Register last checked</td><td>${escapeHtml(input.lastChecked ?? "Not available")}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280;">Sponsors no longer seen this week</td><td>${input.weeklyRemovals}</td></tr>
    </table>
    <p style="font-size:13px;">Free summaries can be up to 7 days behind. “Removed” means no longer seen on the public register.</p>
    <p><a href="${upgrade}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">Get next-morning email and WhatsApp alerts – £29.99/year</a></p>`;
  return {
    subject: input.changes.length ? `Status change: ${input.organisationName} – your Friday summary` : `Your Friday summary: ${input.organisationName}`,
    html: shell("Your free weekly Friday summary", body,
      `${INDEPENDENCE_NOTE} <a href="${unsub}">Unsubscribe in one click</a>.`),
  };
}

function utcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Sends this Friday's summary to every confirmed free watcher exactly once per day. */
export async function runFreeWatchWeeklySummary(now = new Date()): Promise<{ sent: number; failed: number; skipped: number }> {
  const today = utcDate(now);
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const stats = { sent: 0, failed: 0, skipped: 0 };

  const [lastRun] = await db.select({ runDate: monitorJobRuns.runDate }).from(monitorJobRuns)
    .where(eq(monitorJobRuns.status, "success")).orderBy(desc(monitorJobRuns.runDate)).limit(1);
  const [{ count: removalCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(sponsorChanges)
    .where(and(eq(sponsorChanges.changeType, "REMOVED_REVOKED"), gte(sponsorChanges.detectedAt, weekAgo), eq(sponsorChanges.isTest, false)));

  const rows = await db.select({
    signup: freeWatchSignups,
    subscriptionStatus: users.subscriptionStatus,
  }).from(freeWatchSignups)
    .leftJoin(users, eq(users.id, freeWatchSignups.userId))
    .where(and(
      eq(freeWatchSignups.status, "confirmed"),
      or(isNull(freeWatchSignups.lastSummaryDate), lt(freeWatchSignups.lastSummaryDate, today)),
    ));

  for (const { signup, subscriptionStatus } of rows) {
    // Paid subscribers get alerts instead of the free summary.
    if (resolveTier(subscriptionStatus ?? null) !== "free") { stats.skipped++; continue; }
    // Claim atomically so concurrent instances / retries cannot double-send.
    const [claim] = await db.update(freeWatchSignups).set({ lastSummaryDate: today })
      .where(and(
        eq(freeWatchSignups.id, signup.id),
        eq(freeWatchSignups.status, "confirmed"),
        or(isNull(freeWatchSignups.lastSummaryDate), lt(freeWatchSignups.lastSummaryDate, today)),
      )).returning({ id: freeWatchSignups.id });
    if (!claim) { stats.skipped++; continue; }
    try {
      const [sponsor] = await db.select().from(sponsorCanonical).where(eq(sponsorCanonical.fingerprint, signup.fingerprint)).limit(1);
      const changes = await db.select({ changeType: sponsorChanges.changeType, detectedAt: sponsorChanges.detectedAt })
        .from(sponsorChanges)
        .where(and(eq(sponsorChanges.fingerprint, signup.fingerprint), gte(sponsorChanges.detectedAt, weekAgo), eq(sponsorChanges.isTest, false)));
      const { subject, html } = buildWeeklySummaryEmail({
        signupId: signup.id,
        organisationName: sponsor?.currentName ?? signup.organisationName,
        fingerprint: signup.fingerprint,
        status: sponsor?.status,
        lastChecked: lastRun?.runDate ?? null,
        weeklyRemovals: removalCount ?? 0,
        changes,
      });
      const ok = await sendEmailReliably({ from: FROM, to: [signup.email], subject, html }, "[FreeWatch:Weekly]", `free-watch/${signup.id}/${today}`);
      if (!ok) throw new Error("delivery failed");
      stats.sent++;
    } catch (err) {
      // Release the claim so the next run (or a retry the same day) can try again.
      await db.update(freeWatchSignups).set({ lastSummaryDate: signup.lastSummaryDate })
        .where(eq(freeWatchSignups.id, signup.id));
      stats.failed++;
      log.error({ err, signupId: signup.id }, "Weekly summary failed");
    }
  }
  log.info(stats, "Free weekly summary run finished");
  return stats;
}
