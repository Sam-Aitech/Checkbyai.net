// Allowed status transitions for persisted state machines whose status column is
// free text (or a TypeScript-only enum) with no CHECK constraint.
//
// Writers use `statesThatCanReach(table, to)` as the `status IN (...)` part of their
// UPDATE ... WHERE, so a terminal state cannot be overwritten by a late or duplicate
// write. A write that matches no row means "already past that point", not an error.

export type TransitionTable<S extends string> = Readonly<Record<S, readonly S[]>>;

export function canTransition<S extends string>(table: TransitionTable<S>, from: S, to: S): boolean {
  return table[from].includes(to);
}

/** Every state from which `to` can be reached in one step. */
export function statesThatCanReach<S extends string>(table: TransitionTable<S>, to: S): S[] {
  return (Object.keys(table) as S[]).filter((from) => table[from].includes(to));
}

/** A state with no outgoing transitions. */
export function isTerminal<S extends string>(table: TransitionTable<S>, state: S): boolean {
  return table[state].length === 0;
}

// incident_tickets.status. `auto-remediated` is a best-effort automatic fix; a human
// still resolves it. `resolved` is final.
export type IncidentStatus = "open" | "auto-remediated" | "resolved";
export const INCIDENT_TRANSITIONS: TransitionTable<IncidentStatus> = {
  open: ["auto-remediated", "resolved"],
  "auto-remediated": ["resolved"],
  resolved: [],
};

// sponsor_watches.status. A notified or cancelled watch is finished.
export type SponsorWatchStatus = "pending_activation" | "notified" | "cancelled";
export const SPONSOR_WATCH_TRANSITIONS: TransitionTable<SponsorWatchStatus> = {
  pending_activation: ["notified", "cancelled"],
  notified: [],
  cancelled: [],
};

// job_trigger_audit.status. `accepted` may finish directly if the `running` write was lost.
export type JobAuditStatus = "accepted" | "running" | "success" | "failed";
export const JOB_AUDIT_TRANSITIONS: TransitionTable<JobAuditStatus> = {
  accepted: ["running", "success", "failed"],
  running: ["success", "failed"],
  success: [],
  failed: [],
};

// paid_submissions.review_status moves freely between pending / in_progress / completed
// while a review is open, but once the report has been emailed (report_delivered) the
// customer holds a verdict, so it may only stay `completed`. Moving it back left
// reportDelivered=true next to reviewStatus='pending'.
export function isReviewStatusChangeAllowed(
  reportDelivered: boolean | null | undefined,
  next: string | null | undefined,
): boolean {
  if (!reportDelivered) return true;
  return next == null || next === "completed";
}
