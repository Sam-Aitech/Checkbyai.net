// Rules for an admin changing the HITL verdict on a verification result
// (PATCH /api/logs/:id/feedback). Kept free of database imports so it can be unit tested.

export type AdminDecisionStatus = "pending" | "approved" | "fake";

export interface AdminDecisionCurrent {
  reviewState: string | null | undefined;
  adminStatus: string | null | undefined;
}

export type AdminDecisionCheck = { ok: true } | { ok: false; reason: string };

/**
 * A final decision (reviewState 'admin_final') can be corrected to Genuine or Fake, which
 * is what the admin screens do, but it cannot be sent back to 'pending'. That used to leave
 * a row that was admin_final yet had no decision, and the customer-facing verdict logic
 * has no rule for it.
 */
export function checkAdminDecision(
  current: AdminDecisionCurrent,
  next: AdminDecisionStatus,
): AdminDecisionCheck {
  if (next === "pending" && current.reviewState === "admin_final") {
    return {
      ok: false,
      reason: "A final decision can be changed to Genuine or Fake, but not reset to pending",
    };
  }
  return { ok: true };
}

/** Genuine and Fake are decisions; 'pending' is not. */
export function isFinalDecision(status: AdminDecisionStatus): boolean {
  return status === "approved" || status === "fake";
}
