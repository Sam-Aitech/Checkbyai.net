// CoS Daily Credits Monthly plans store the raw Stripe subscription status in
// cos_daily_subscriptions.status. Entitlement is `validThrough > now` AND a
// status that is not one of the ended states below.
//
// `past_due` stays entitled on purpose: Stripe is still retrying the payment and
// the customer has already paid for the current period. The spelling
// `cancelled` is included because the rest of the schema uses it.
export const COS_DAILY_ENDED_STATUSES = [
  "canceled",
  "cancelled",
  "unpaid",
  "incomplete_expired",
  "paused",
] as const;

export function isCosDailyStatusEntitled(status: string | null | undefined): boolean {
  if (!status) return true;
  return !(COS_DAILY_ENDED_STATUSES as readonly string[]).includes(status.trim().toLowerCase());
}
