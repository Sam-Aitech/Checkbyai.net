/**
 * Emails around the CoS review lifecycle: tell the admin a customer is
 * waiting, remind them if nobody has looked, and tell the customer the final
 * verdict. All sends are best-effort and never throw into the request path.
 */
import { sql } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { logger } from "../utils/logger";
import { getAppUrl } from "../utils/appUrl";
import { esc } from "../utils/emailTemplates";
import { sendEmailReliably } from "../utils/resilientEmail";
import {
  buildAdminPendingReviewEmail,
  buildResultReadyEmail,
  renderBrandedEmail,
} from "../utils/brandedEmails";
import { emitToUser } from "./socketGateway";

const REASON_LABELS: Record<string, string> = {
  suspicious: "Suspicious result",
  low_confidence: "Low confidence",
  engine_error: "Engine error",
  timeout: "Engine timeout",
  probe_hold: "Possible probing",
};

/** A pending item older than this gets one reminder email. */
export const REVIEW_REMINDER_AFTER_MS = 2 * 60 * 60 * 1000;
const REMINDER_BATCH_LIMIT = 50;

function adminEmail(): string | null {
  const to = process.env.ADMIN_EMAIL;
  if (!to) {
    logger.error("[Review] ADMIN_EMAIL is not set — a customer is waiting on review but no admin email was sent");
    return null;
  }
  return to;
}

export interface PendingRowInfo {
  id: number;
  receiptId?: string | null;
  userId?: string | null;
  documentHash?: string | null;
  filename?: string | null;
  disclosureTier?: string | null;
  pendingReason?: string | null;
}

/** Tells the admin a customer is waiting. Safe to call once, right after the pending row commits. */
export async function notifyAdminPendingReview(row: PendingRowInfo): Promise<void> {
  try {
    const to = adminEmail();
    if (!to) return;
    const user = row.userId ? await storage.getUser(row.userId).catch(() => undefined) : undefined;
    const mail = buildAdminPendingReviewEmail({
      verificationId: row.id,
      receiptId: row.receiptId,
      userEmail: user?.email,
      tier: row.disclosureTier ?? "standard",
      reason: REASON_LABELS[row.pendingReason ?? "suspicious"] ?? "Needs review",
      documentHash: row.documentHash,
      filename: row.filename,
    });
    await sendEmailReliably(
      { from: "CheckByAI <alerts@checkbyai.net>", to: [to], subject: mail.subject, html: mail.html },
      "[Review:Admin]",
      `pending-review:${row.id}`,
    );
  } catch (err) {
    logger.error({ err, verificationId: row.id }, "[Review] Failed to notify admin of pending review");
  }
}

/** Pushes the final verdict to an open page and emails the customer. */
export async function notifyUserFinalResult(args: {
  userId: string | null | undefined;
  verificationId: number;
  receiptId?: string | null;
  verdict: "genuine" | "fake";
  isCorrection?: boolean;
  note?: string | null;
}): Promise<void> {
  if (!args.userId) return;
  try {
    emitToUser(args.userId, "VERIFICATION_REVIEWED", {
      verificationId: args.verificationId,
      receiptId: args.receiptId ?? null,
      verdict: args.verdict,
    });
  } catch (err) {
    logger.warn({ err }, "[Review] Realtime push failed (non-fatal)");
  }
  try {
    const user = await storage.getUser(args.userId);
    if (!user?.email) {
      logger.error({ verificationId: args.verificationId }, "[Review] Customer has no email — final result email not sent");
      return;
    }
    const mail = buildResultReadyEmail({ verdict: args.verdict, receiptId: args.receiptId, isCorrection: args.isCorrection, note: args.note });
    await sendEmailReliably(
      { from: "CheckByAI <no-reply@checkbyai.net>", to: [user.email], subject: mail.subject, html: mail.html },
      "[Review:User]",
    );
  } catch (err) {
    logger.error({ err, verificationId: args.verificationId }, "[Review] Failed to email final result");
  }
}

/** Asks the customer for more details while their result stays pending. */
export async function notifyUserMoreInfo(args: {
  userId: string | null | undefined;
  verificationId: number;
  note?: string;
}): Promise<void> {
  if (!args.userId) return;
  try {
    const user = await storage.getUser(args.userId);
    if (!user?.email) return;
    const note = args.note
      ? `<p style="margin:12px 0 0 0;padding:12px;background:#f1f5f9;border-radius:8px;">${esc(args.note)}</p>`
      : "";
    const html = renderBrandedEmail({
      tone: "info",
      preheader: "We need a few more details to finish your CoS check.",
      title: "We need a few more details",
      bodyHtml: `<p style="margin:0;">To finish checking your document with the company, our team needs a little more information. Please email <a href="mailto:support@checkbyai.net" style="color:#1d4ed8;">support@checkbyai.net</a> with your offer letter or screenshots of the Certificate of Sponsorship, quoting check #${args.verificationId}.</p>${note}`,
      cta: { label: "Email our team", url: `mailto:support@checkbyai.net?subject=${encodeURIComponent(`CoS check #${args.verificationId}`)}` },
    });
    await sendEmailReliably(
      { from: "CheckByAI <no-reply@checkbyai.net>", to: [user.email], subject: "We need a few more details for your CoS check", html },
      "[Review:MoreInfo]",
    );
  } catch (err) {
    logger.error({ err, verificationId: args.verificationId }, "[Review] Failed to email more-info request");
  }
}

/** Emails the customer a note an admin saved on a check, pointing them to their history. */
export async function notifyUserNote(args: {
  userId: string | null | undefined;
  verificationId: number;
  note: string;
}): Promise<boolean> {
  if (!args.userId) return false;
  try {
    const user = await storage.getUser(args.userId);
    if (!user?.email) return false;
    const html = renderBrandedEmail({
      tone: "info",
      preheader: "Our team added a note to your CoS check.",
      title: "A note from our team",
      bodyHtml: `<p style="margin:0;">Our team added a note to your CoS check #${args.verificationId}:</p><p style="margin:12px 0 0 0;padding:12px;background:#f1f5f9;border-radius:8px;">${esc(args.note)}</p><p style="margin:12px 0 0 0;color:#64748b;font-size:13px;">The note and your result are saved in your account. Sign in and open your history to see them again.</p>`,
      cta: { label: "See my result", url: `${getAppUrl()}/history` },
    });
    return await sendEmailReliably(
      { from: "CheckByAI <no-reply@checkbyai.net>", to: [user.email], subject: "A note from our team about your CoS check", html },
      "[Review:Note]",
    );
  } catch (err) {
    logger.error({ err, verificationId: args.verificationId }, "[Review] Failed to email admin note");
    return false;
  }
}

/**
 * Emails a confident verdict to a single-check buyer at creation time. Their
 * on-screen view is shown once, so this is the copy they can always get back to.
 */
export async function emailInstantResult(args: {
  userId: string;
  receiptId?: string | null;
  verdict: "genuine" | "fake";
}): Promise<void> {
  try {
    const user = await storage.getUser(args.userId);
    if (!user?.email) return;
    const mail = buildResultReadyEmail({ verdict: args.verdict, receiptId: args.receiptId });
    await sendEmailReliably(
      { from: "CheckByAI <no-reply@checkbyai.net>", to: [user.email], subject: mail.subject, html: mail.html },
      "[Review:Instant]",
    );
  } catch (err) {
    logger.error({ err }, "[Review] Failed to email instant result");
  }
}

/**
 * One reminder per stale pending item (marker in processed_checkouts, so
 * multiple app instances cannot double-send). Returns how many items were included.
 */
export async function remindStalePendingReviews(now: Date = new Date()): Promise<number> {
  const claimedSessionIds: string[] = [];
  const releaseClaims = async () => {
    for (const sessionId of claimedSessionIds) {
      try {
        await db.execute(sql`DELETE FROM processed_checkouts WHERE session_id = ${sessionId}`);
      } catch (err) {
        logger.error({ err }, "[Review] Failed to release an unsent reminder claim");
      }
    }
  };

  try {
    const queue = await storage.getPendingReviewQueue(REMINDER_BATCH_LIMIT);
    const stale = queue.filter(
      (r) => r.verifiedAt && now.getTime() - new Date(r.verifiedAt).getTime() >= REVIEW_REMINDER_AFTER_MS,
    );
    const fresh: typeof stale = [];
    for (const r of stale) {
      const res = await db.execute(
        sql`INSERT INTO processed_checkouts (session_id) VALUES (${`review-reminder:${r.id}`}) ON CONFLICT (session_id) DO NOTHING RETURNING session_id`,
      );
      if (((res as { rows?: unknown[] }).rows ?? []).length > 0) {
        fresh.push(r);
        claimedSessionIds.push(`review-reminder:${r.id}`);
      }
    }
    if (fresh.length === 0) return 0;
    const to = adminEmail();
    if (!to) {
      await releaseClaims();
      return 0;
    }

    const list = fresh
      .map((r) => {
        const hours = Math.floor((now.getTime() - new Date(r.verifiedAt as Date).getTime()) / 3600000);
        return `<li style="margin:6px 0;">#${r.id} · ${r.userEmail ?? "unknown"} · ${REASON_LABELS[r.pendingReason ?? "suspicious"] ?? "Needs review"} · waiting ${hours}h</li>`;
      })
      .join("");
    const html = renderBrandedEmail({
      tone: "danger",
      preheader: `${fresh.length} customer(s) are still waiting for a CoS result.`,
      title: `${fresh.length} customer${fresh.length === 1 ? " is" : "s are"} still waiting`,
      bodyHtml: `<p style="margin:0 0 8px 0;">These results have been waiting more than 2 hours for your review:</p><ul style="margin:0;padding-left:20px;">${list}</ul>`,
      cta: { label: "Open review queue", url: `${getAppUrl()}/admin?tab=cos-review` },
    });
    const sent = await sendEmailReliably(
      { from: "CheckByAI <alerts@checkbyai.net>", to: [to], subject: `Reminder: ${fresh.length} CoS result(s) waiting for review`, html },
      "[Review:Reminder]",
      `review-reminder:${fresh.map((r) => r.id).sort((a, b) => a - b).join(",")}`,
    );
    if (!sent) {
      await releaseClaims();
      return 0;
    }
    return fresh.length;
  } catch (err) {
    await releaseClaims();
    logger.error({ err }, "[Review] Reminder sweep failed");
    return 0;
  }
}

