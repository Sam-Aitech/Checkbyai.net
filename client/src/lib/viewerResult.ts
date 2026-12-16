/**
 * Shapes returned by the server for a CoS result. Customers only ever receive
 * `ViewerResult` (a verdict or a "please wait" state, no check names or
 * confidence); `AdminDetail` is present for admins only.
 */
export type ViewerVerdict = "genuine" | "fake" | "suspicious";
export type ViewerStatus = "ready" | "pending" | "already_viewed";

export interface ViewerResult {
  status: ViewerStatus;
  verificationId: number;
  receiptId: string | null;
  verdict: ViewerVerdict | null;
  message: string;
  needsMoreInfo: boolean;
  /** Note from our team for this check. Absent on older responses. */
  adminNote?: string | null;
  /** Unlimited only: every check passed. A flag, never a count or names. */
  allChecksPassed?: true;
}

export interface AdminDetail {
  result: string;
  confidence: number;
  reviewState: string | null;
  pendingReason: string | null;
  checks: Array<{
    name: string;
    passed: boolean;
    severity: "critical" | "warning" | "info";
    message: string;
    kind?: "forensic" | "advisory";
  }>;
  mismatchedFields?: string[];
  cosCheck?: import("../../../shared/mis-types").COSCheckResult | null;
  metadata?: Record<string, any>;
}

export interface HistoryItem {
  id: number;
  receiptId: string | null;
  filename: string;
  verifiedAt: string;
  verification: ViewerResult;
  admin?: AdminDetail;
}

const FALLBACK_PENDING_MESSAGE =
  "Your document is saved to your account and is being checked. This usually takes 30 to 60 minutes. We will email you when it is done, and you can sign back in at any time to see the result in your history.";

/** Defensive parse: anything unexpected renders as the calm waiting state, never as a verdict. */
export function parseViewerResult(raw: unknown): ViewerResult {
  const v = (raw ?? {}) as Partial<ViewerResult>;
  const status: ViewerStatus = v.status === "ready" || v.status === "already_viewed" ? v.status : "pending";
  const verdict: ViewerVerdict | null =
    status === "ready" && (v.verdict === "genuine" || v.verdict === "fake" || v.verdict === "suspicious") ? v.verdict : null;
  return {
    status: status === "ready" && !verdict ? "pending" : status,
    verificationId: typeof v.verificationId === "number" ? v.verificationId : 0,
    receiptId: typeof v.receiptId === "string" ? v.receiptId : null,
    verdict,
    message: typeof v.message === "string" && v.message ? v.message : FALLBACK_PENDING_MESSAGE,
    needsMoreInfo: v.needsMoreInfo === true,
    adminNote: typeof v.adminNote === "string" && v.adminNote.trim() ? v.adminNote.trim() : null,
    ...(v.allChecksPassed === true ? { allChecksPassed: true as const } : {}),
  };
}

export const STILL_PROCESSING_RESULT: ViewerResult = {
  status: "pending",
  verificationId: 0,
  receiptId: null,
  verdict: null,
  message:
    "Your document is still being checked. This usually takes 30 to 60 minutes. It is saved to your account, so you can sign back in later and find the result in your history. We will email you when it is ready.",
  needsMoreInfo: false,
  adminNote: null,
};
