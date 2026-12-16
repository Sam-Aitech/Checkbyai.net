// Decision logic for the post-checkout payment poll (CheckoutSuccess).
//
// Stripe webhooks can lag behind the redirect by 10-20s, so an "unpaid" answer
// or a transient network error is retried until the attempt budget is spent.
// Keeping this a pure function means the page can never be left in a state where
// it is neither polling nor showing a result.

export const MAX_VERIFY_ATTEMPTS = 10;
export const VERIFY_POLL_INTERVAL_MS = 3000;

export type VerifyOutcome = "paid" | "unpaid" | "error";
export type PollStep = "done" | "retry" | "failed";

/**
 * @param attempt zero-based index of the attempt that just finished
 * @returns `done` when paid, `retry` while attempts remain, otherwise `failed`
 */
export function nextPollStep(
  attempt: number,
  outcome: VerifyOutcome,
  maxAttempts: number = MAX_VERIFY_ATTEMPTS,
): PollStep {
  if (outcome === "paid") return "done";
  return attempt + 1 < maxAttempts ? "retry" : "failed";
}
