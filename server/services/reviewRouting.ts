/**
 * CoS result routing: decides whether a verification verdict is shown to the
 * user immediately or held for an admin to review, and which disclosure tier
 * the buyer's plan gets. Pure functions only so both persistence paths
 * (inline in routes/verification.ts and the BullMQ worker) share one rule.
 */

/** Minimum engine confidence (0-100) for a genuine verdict to be shown without human review. */
export const AUTO_GENUINE_MIN_CONFIDENCE = 85;
/** Fake is held to a higher bar: wrongly accusing a real document costs more than a short wait. */
export const AUTO_FAKE_MIN_CONFIDENCE = 90;

export type ReviewState = "auto_final" | "pending_review" | "admin_final";
export type PendingReason = "suspicious" | "low_confidence" | "engine_error" | "timeout" | "probe_hold";
export type DisclosureTier = "single" | "standard" | "unlimited";

export interface ReviewRoute {
  reviewState: ReviewState;
  pendingReason: PendingReason | null;
}

interface RouteInput {
  result: string;
  confidence: number;
  /** True when the verdict was copied from a previous admin decision on the same document hash. */
  isAdminOverride?: boolean;
  /**
   * True when the probe-family detector flagged this upload in enforce mode. The verdict, whatever
   * it is, is withheld from the customer until an admin releases it.
   */
  probeHold?: boolean;
}

export function decideReviewRoute({ result, confidence, isAdminOverride, probeHold }: RouteInput): ReviewRoute {
  // A human decision on this exact document always stands.
  if (isAdminOverride) return { reviewState: "admin_final", pendingReason: null };
  // Held whatever the verdict: showing either outcome would still answer a probe.
  if (probeHold) return { reviewState: "pending_review", pendingReason: "probe_hold" };

  if (result === "genuine") {
    return confidence >= AUTO_GENUINE_MIN_CONFIDENCE
      ? { reviewState: "auto_final", pendingReason: null }
      : { reviewState: "pending_review", pendingReason: "low_confidence" };
  }
  if (result === "fake") {
    return confidence >= AUTO_FAKE_MIN_CONFIDENCE
      ? { reviewState: "auto_final", pendingReason: null }
      : { reviewState: "pending_review", pendingReason: "low_confidence" };
  }
  // 'suspicious', 'inconclusive' or anything unexpected: fail closed to a human.
  return { reviewState: "pending_review", pendingReason: "suspicious" };
}

/** Route used when the engine could not produce a verdict at all. */
export function engineFailureRoute(kind: "engine_error" | "timeout" = "engine_error"): ReviewRoute {
  return { reviewState: "pending_review", pendingReason: kind };
}

interface TierInput {
  isUnlimited: boolean;
  useCredits: boolean;
  /** users.single_credits at the time of the check (before it is spent). */
  singleCredits: number | null | undefined;
}

/** Disclosure tier is fixed when the result is created so later balance changes do not alter it. */
export function resolveDisclosureTier({ isUnlimited, useCredits, singleCredits }: TierInput): DisclosureTier {
  if (isUnlimited) return "unlimited";
  if (useCredits && (singleCredits ?? 0) > 0) return "single";
  return "standard";
}

export function isDisclosureTier(value: unknown): value is DisclosureTier {
  return value === "single" || value === "standard" || value === "unlimited";
}
