/**
 * Customer-facing promises for the COS check. One place, so the sign-in gate, the no-credits gate
 * and the pricing page cannot drift from what the product does:
 *  - customers get a clear Genuine or Fake result (never a findings report),
 *  - unclear documents are checked by our team and the answer is emailed,
 *  - access starts as soon as payment is confirmed (no later approval step).
 * funnelCopy.test.ts fails if a stale promise comes back.
 */
export const COS_CLEAR_RESULT = "Upload a CoS document and get a clear Genuine or Fake result.";
export const COS_UNCLEAR_REVIEWED = "Unclear documents are checked by our team, and we email you the answer.";
export const COS_ACCESS_STARTS = "Access starts as soon as your payment is confirmed.";
