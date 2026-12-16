import { describe, expect, it } from "vitest";
import { hasPaidCosAccess, resolveCosEntitlement } from "@shared/cosEntitlement";
import { resolveDisclosureTier } from "../reviewRouting";

const TODAY = "2026-09-15";

describe("resolveCosEntitlement", () => {
  it("recognizes paid CoS subscriptions and credits without treating approval as paid", () => {
    expect(hasPaidCosAccess({ cosCheckApproved: true })).toBe(false);
    expect(hasPaidCosAccess({ cosCheckSubscription: true })).toBe(true);
    expect(hasPaidCosAccess({ credits: 1 })).toBe(true);
    expect(hasPaidCosAccess({ cosDailyPlanActive: true })).toBe(true);
  });

  it("grants a finite daily CoS allowance without treating the monthly plan as unlimited", () => {
    expect(resolveCosEntitlement({
      cosDailyPlanActive: true,
      cosDailyCreditsRemaining: 10,
      cosDailyPlanValidThrough: "2026-10-15T12:00:00.000Z",
      cosDailyCreditsExpireAt: "2026-09-16T00:00:00.000Z",
    }, 1, TODAY)).toMatchObject({
      hasAccess: true,
      canVerify: true,
      isUnlimited: false,
      remaining: 10,
      cosDailyCreditsRemaining: 10,
      consumptionSource: "cos_daily",
    });
    expect(resolveCosEntitlement({
      cosDailyPlanActive: true,
      cosDailyCreditsRemaining: 10,
    }, -1, TODAY)).toMatchObject({
      isUnlimited: false,
      remaining: 10,
    });
  });

  it("spends the allowance that expires first and does not roll a depleted daily plan into free checks", () => {
    expect(resolveCosEntitlement({
      credits: 20,
      expiringCredits: 20,
      earliestCreditExpiresAt: "2026-09-15T23:00:00.000Z",
      cosDailyPlanActive: true,
      cosDailyCreditsRemaining: 10,
      cosDailyCreditsExpireAt: "2026-09-16T00:00:00.000Z",
    }, 1, TODAY).consumptionSource).toBe("credits");

    expect(resolveCosEntitlement({
      cosDailyPlanActive: true,
      cosDailyCreditsRemaining: 0,
    }, 2, TODAY)).toMatchObject({
      hasAccess: true,
      canVerify: false,
      remaining: 0,
      consumptionSource: "none",
    });
  });

  it("spends an expiring pack before an older single-check balance and selects single disclosure only afterward", () => {
    const mixedBalance = resolveCosEntitlement({
      credits: 51,
      singleCredits: 1,
      expiringCredits: 50,
      earliestCreditExpiresAt: "2026-09-16T12:00:00.000Z",
    }, 1, TODAY);
    expect(mixedBalance).toMatchObject({
      credits: 51,
      singleCredits: 1,
      expiringCredits: 50,
      consumptionSource: "credits",
    });
    expect(resolveDisclosureTier({
      isUnlimited: false,
      useCredits: true,
      singleCredits: mixedBalance.consumptionSource === "single" ? mixedBalance.singleCredits : 0,
    })).toBe("standard");

    const singleOnly = resolveCosEntitlement({
      credits: 1,
      singleCredits: 1,
    }, 1, TODAY);
    expect(singleOnly.consumptionSource).toBe("single");
    expect(resolveDisclosureTier({
      isUnlimited: false,
      useCredits: true,
      singleCredits: singleOnly.consumptionSource === "single" ? singleOnly.singleCredits : 0,
    })).toBe("single");
  });

  it("treats an explicit admin unlimited limit as unlimited without changing the Pro plan", () => {
    expect(
      resolveCosEntitlement(
        { subscriptionStatus: "pro", verificationLimit: -1, credits: 0 },
        1,
        TODAY,
      ),
    ).toMatchObject({
      subscriptionStatus: "pro",
      hasAccess: true,
      canVerify: true,
      isUnlimited: true,
      remaining: null,
      accessSource: "admin_limit",
    });
  });

  it("does not make Pro unlimited without an explicit CoS entitlement", () => {
    expect(resolveCosEntitlement({ subscriptionStatus: "pro", credits: 0 }, 1, TODAY)).toMatchObject({
      hasAccess: false,
      canVerify: false,
      isUnlimited: false,
      remaining: 0,
    });
  });

  it("adds purchased credits to a finite custom allowance and consumes credits first", () => {
    expect(
      resolveCosEntitlement(
        { verificationLimit: 5, totalVerificationsUsed: 2, credits: 3 },
        1,
        TODAY,
      ),
    ).toMatchObject({
      hasAccess: true,
      remaining: 6,
      consumptionSource: "credits",
    });
  });

  it("reports a finite custom limit exhausted after its usage is consumed", () => {
    expect(
      resolveCosEntitlement(
        { cosCheckApproved: true, verificationLimit: 2, totalVerificationsUsed: 2 },
        1,
        TODAY,
      ),
    ).toMatchObject({
      hasAccess: true,
      canVerify: false,
      remaining: 0,
      consumptionSource: "none",
    });
  });

  it("does not grant a free daily check to an approved non-paying user", () => {
    expect(
      resolveCosEntitlement(
        {
          cosCheckApproved: true,
          dailyVerificationsUsed: 1,
          lastVerificationDate: "2026-09-14",
        },
        2,
        TODAY,
      ),
    ).toMatchObject({
      hasAccess: false,
      canVerify: false,
      remaining: 0,
      consumptionSource: "none",
    });
  });

  it("does not let an approved non-paying user verify after the daily allowance date changes", () => {
    expect(
      resolveCosEntitlement(
        {
          cosCheckApproved: true,
          dailyVerificationsUsed: 1,
          lastVerificationDate: TODAY,
        },
        1,
        TODAY,
      ),
    ).toMatchObject({
      hasAccess: false,
      canVerify: false,
      remaining: 0,
      consumptionSource: "none",
    });
  });

  it("blocks a restricted user even when another grant is unlimited", () => {
    expect(
      resolveCosEntitlement(
        { isRestricted: true, verificationLimit: -1, cosCheckSubscription: true },
        -1,
        TODAY,
      ),
    ).toMatchObject({
      hasAccess: false,
      canVerify: false,
      isUnlimited: false,
      accessSource: "restricted",
    });
  });
});