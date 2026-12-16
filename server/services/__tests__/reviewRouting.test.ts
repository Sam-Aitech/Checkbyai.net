import { describe, expect, it } from "vitest";
import {
  AUTO_FAKE_MIN_CONFIDENCE,
  AUTO_GENUINE_MIN_CONFIDENCE,
  decideReviewRoute,
  engineFailureRoute,
  resolveDisclosureTier,
} from "../reviewRouting";

describe("decideReviewRoute", () => {
  it("shows a confident genuine immediately", () => {
    expect(decideReviewRoute({ result: "genuine", confidence: AUTO_GENUINE_MIN_CONFIDENCE })).toEqual({
      reviewState: "auto_final",
      pendingReason: null,
    });
  });

  it("holds a low-confidence genuine for review", () => {
    expect(decideReviewRoute({ result: "genuine", confidence: AUTO_GENUINE_MIN_CONFIDENCE - 1 })).toEqual({
      reviewState: "pending_review",
      pendingReason: "low_confidence",
    });
  });

  it("holds fake to a higher bar than genuine", () => {
    expect(AUTO_FAKE_MIN_CONFIDENCE).toBeGreaterThanOrEqual(AUTO_GENUINE_MIN_CONFIDENCE);
    expect(decideReviewRoute({ result: "fake", confidence: AUTO_FAKE_MIN_CONFIDENCE }).reviewState).toBe("auto_final");
    expect(decideReviewRoute({ result: "fake", confidence: AUTO_FAKE_MIN_CONFIDENCE - 1 })).toEqual({
      reviewState: "pending_review",
      pendingReason: "low_confidence",
    });
  });

  it.each(["suspicious", "inconclusive", "", "garbage"])("fails closed to review for '%s'", (result) => {
    expect(decideReviewRoute({ result, confidence: 100 })).toEqual({
      reviewState: "pending_review",
      pendingReason: "suspicious",
    });
  });

  it("treats a verdict copied from a previous admin decision as already final", () => {
    expect(decideReviewRoute({ result: "fake", confidence: 99, isAdminOverride: true })).toEqual({
      reviewState: "admin_final",
      pendingReason: null,
    });
  });

  it("routes engine failures to review with the right reason", () => {
    expect(engineFailureRoute()).toEqual({ reviewState: "pending_review", pendingReason: "engine_error" });
    expect(engineFailureRoute("timeout").pendingReason).toBe("timeout");
  });
});

describe("resolveDisclosureTier", () => {
  it("unlimited wins over everything", () => {
    expect(resolveDisclosureTier({ isUnlimited: true, useCredits: true, singleCredits: 1 })).toBe("unlimited");
  });
  it("uses the single tier only when a single credit is being spent", () => {
    expect(resolveDisclosureTier({ isUnlimited: false, useCredits: true, singleCredits: 1 })).toBe("single");
    expect(resolveDisclosureTier({ isUnlimited: false, useCredits: false, singleCredits: 1 })).toBe("standard");
    expect(resolveDisclosureTier({ isUnlimited: false, useCredits: true, singleCredits: 0 })).toBe("standard");
    expect(resolveDisclosureTier({ isUnlimited: false, useCredits: true, singleCredits: null })).toBe("standard");
  });
});

describe("decideReviewRoute with a probe hold", () => {
  const held = { reviewState: "pending_review", pendingReason: "probe_hold" };

  it("holds a confident genuine verdict for review", () => {
    expect(decideReviewRoute({ result: "genuine", confidence: 99, probeHold: true })).toEqual(held);
  });

  it("holds a confident fake verdict too, so neither outcome answers a probe", () => {
    expect(decideReviewRoute({ result: "fake", confidence: 99, probeHold: true })).toEqual(held);
  });

  it("never overrides a previous human decision on the same document", () => {
    expect(decideReviewRoute({ result: "genuine", confidence: 99, isAdminOverride: true, probeHold: true })).toEqual({
      reviewState: "admin_final",
      pendingReason: null,
    });
  });

  it("changes nothing when the hold is absent or false", () => {
    const plain = decideReviewRoute({ result: "genuine", confidence: 99 });
    expect(decideReviewRoute({ result: "genuine", confidence: 99, probeHold: false })).toEqual(plain);
    expect(plain.reviewState).toBe("auto_final");
  });

  it("leaves engine failures on their own reason", () => {
    expect(engineFailureRoute("engine_error")).toEqual({ reviewState: "pending_review", pendingReason: "engine_error" });
  });
});
