/**
 * What a CoS result viewer is allowed to see.
 *
 * Everyone except admins gets a deliberately small payload: a verdict (or a
 * "please wait" state) and one sentence. Check names, confidence and
 * mismatched fields are never returned to a non-admin, so hiding them is
 * enforced by the API and not only by the UI. Unlimited plans additionally get
 * a single boolean ("all security checks passed"): never a count, never names,
 * so customers learn nothing about how many checks exist or what they are.
 */
import type { DisclosureTier } from "../services/reviewRouting";

const ADMIN_OVERRIDE_CHECK_NAME = "Admin Human Review Override";

export const RESULT_MESSAGES = {
  genuine:
    "No signs of tampering were found in this file. This checks the document only: confirm your sponsor's licence and CoS reference on GOV.UK before relying on it.",
  fake:
    "This document failed critical checks and appears to be fabricated or altered. Do not submit it to the Home Office.",
  pending:
    "Your document is saved to your account and is being checked with the company and other data. This usually takes 30 to 60 minutes. We will email you when it is done, and you can sign back in at any time to see the result in your history.",
  pendingUnlimited:
    "Your document is saved to your account and is being checked with the company and other data. This usually takes 30 to 60 minutes. We may need a few more details from you. We will email you when it is done, and you can sign back in at any time to see the result in your history.",
  needsMoreInfo:
    "We need a few more details to finish your check. Our team will contact you by email.",
  legacySuspicious:
    "This older result was marked suspicious and needs an expert check. Please contact our team.",
} as const;

export interface DisclosureRow {
  id: number;
  receiptId: string | null;
  documentHash?: string | null;
  result: string;
  reviewState?: string | null;
  disclosureTier?: string | null;
  adminStatus?: string | null;
  viewedAt?: Date | string | null;
  needsMoreInfo?: boolean | null;
  customerNote?: string | null;
  verifiedAt?: Date | string | null;
  analysisDetails?: unknown;
}

export type ViewerStatus = "ready" | "pending" | "already_viewed";

export interface ViewerResult {
  status: ViewerStatus;
  verificationId: number;
  receiptId: string | null;
  /** null while pending or after the single-check window closes. */
  verdict: "genuine" | "fake" | "suspicious" | null;
  message: string;
  needsMoreInfo: boolean;
  /** Note an admin wrote for the customer. Never the internal review reasoning. */
  adminNote: string | null;
  /** Unlimited tier only, genuine only: every check passed. A flag, never a count or names. */
  allChecksPassed?: true;
}

export interface ShapedResult {
  viewer: ViewerResult;
  /** Caller must persist viewed_at = now when true. */
  markViewed: boolean;
}

/** Verdict a viewer is entitled to: an admin decision always wins over the engine result. */
export function finalVerdict(row: DisclosureRow): "genuine" | "fake" | "suspicious" | null {
  if (row.reviewState === "admin_final") {
    if (row.adminStatus === "fake") return "fake";
    if (row.adminStatus === "approved") return "genuine";
    return null;
  }
  if (row.reviewState === "pending_review") return null;
  // Legacy rows (no review_state) that an admin already ruled on keep that ruling.
  if (!row.reviewState && row.adminStatus === "fake") return "fake";
  if (!row.reviewState && row.adminStatus === "approved") return "genuine";
  if (row.result === "genuine" || row.result === "fake" || row.result === "suspicious") return row.result;
  return null;
}

/** True only when more than one real check ran and every one passed. Never exposes how many. */
function allChecksPassed(analysisDetails: unknown): boolean {
  const checks = (analysisDetails as { checks?: unknown } | null)?.checks;
  if (!Array.isArray(checks)) return false;
  const forensic = checks.filter(
    (c) => c && typeof c === "object" && (c as { kind?: string }).kind !== "advisory",
  ) as Array<{ passed?: boolean; name?: string }>;
  if (forensic.some((c) => c.name === ADMIN_OVERRIDE_CHECK_NAME)) return false;
  return forensic.length >= 2 && forensic.every((c) => c.passed === true);
}

function cleanNote(note: string | null | undefined): string | null {
  const trimmed = typeof note === "string" ? note.trim() : "";
  return trimmed ? trimmed : null;
}

export function shapeVerificationForViewer(
  row: DisclosureRow,
  // Results stay readable in the owner's account, so the old show-once arguments are ignored.
  _now: Date = new Date(),
  _opts: { consume?: boolean } = {},
): ShapedResult {
  const tier = (row.disclosureTier as DisclosureTier | null | undefined) ?? "standard";
  const base = {
    verificationId: row.id,
    receiptId: row.receiptId,
    needsMoreInfo: row.needsMoreInfo === true,
    adminNote: cleanNote(row.customerNote),
  };
  const verdict = finalVerdict(row);

  if (verdict === null) {
    const message = row.needsMoreInfo
      ? RESULT_MESSAGES.needsMoreInfo
      : tier === "unlimited"
        ? RESULT_MESSAGES.pendingUnlimited
        : RESULT_MESSAGES.pending;
    return { viewer: { ...base, status: "pending", verdict: null, message }, markViewed: false };
  }

  // Rows created before the review lifecycle existed (reviewState null) keep a legacy suspicious label.
  if (verdict === "suspicious") {
    return {
      viewer: { ...base, status: "ready", verdict, message: RESULT_MESSAGES.legacySuspicious },
      markViewed: false,
    };
  }

  const viewer: ViewerResult = {
    ...base,
    status: "ready",
    verdict,
    message: verdict === "genuine" ? RESULT_MESSAGES.genuine : RESULT_MESSAGES.fake,
  };
  if (tier === "unlimited" && verdict === "genuine" && allChecksPassed(row.analysisDetails)) {
    viewer.allChecksPassed = true;
  }
  return { viewer, markViewed: false };
}
