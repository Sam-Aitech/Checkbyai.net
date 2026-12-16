export type CosAccessSource =
  | "restricted"
  | "admin"
  | "cos_subscription"
  | "admin_limit"
  | "plan"
  | "credits"
  | "none";

export type CosConsumptionSource =
  | "unlimited"
  | "credits"
  | "cos_daily"
  | "single"
  | "custom_limit"
  | "daily"
  | "none";

export interface CosEntitlementUser {
  role?: string | null;
  subscriptionStatus?: string | null;
  credits?: number | null;
  singleCredits?: number | null;
  expiringCredits?: number | null;
  earliestCreditExpiresAt?: Date | string | null;
  cosDailyPlanActive?: boolean | null;
  cosDailyPlanValidThrough?: Date | string | null;
  cosDailyCreditsRemaining?: number | null;
  cosDailyCreditsExpireAt?: Date | string | null;
  dailyVerificationsUsed?: number | null;
  lastVerificationDate?: string | null;
  verificationLimit?: number | null;
  totalVerificationsUsed?: number | null;
  isRestricted?: boolean | null;
  cosCheckApproved?: boolean | null;
  cosCheckSubscription?: boolean | null;
}

export interface CosEntitlement {
  subscriptionStatus: string;
  credits: number;
  singleCredits: number;
  expiringCredits: number;
  /** When the soonest-expiring pack credits run out. Null when no credits expire. */
  creditsExpireAt: string | null;
  cosDailyPlanActive: boolean;
  cosDailyPlanValidThrough: string | null;
  cosDailyCreditsRemaining: number;
  cosDailyCreditsExpireAt: string | null;
  hasAccess: boolean;
  canVerify: boolean;
  isUnlimited: boolean;
  remaining: number | null;
  accessSource: CosAccessSource;
  consumptionSource: CosConsumptionSource;
}

function safeCount(value: number | null | undefined): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value as number)) : 0;
}

function timeValue(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

export function hasPaidCosAccess(user: CosEntitlementUser): boolean {
  if (user.isRestricted === true) return false;

  return (
    user.cosCheckSubscription === true ||
    safeCount(user.credits) > 0 ||
    user.cosDailyPlanActive === true ||
    safeCount(user.cosDailyCreditsRemaining) > 0 ||
    user.subscriptionStatus === "unlimited" ||
    user.subscriptionStatus === "enterprise"
  );
}

export function normalizeDailyVerificationLimit(value: string | number | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(value ?? "", 10);
  return parsed === -1 || (Number.isInteger(parsed) && parsed > 0) ? parsed : 1;
}

export function resolveCosEntitlement(
  user: CosEntitlementUser,
  defaultDailyLimit: string | number | null | undefined = 1,
  today = new Date().toISOString().split("T")[0],
): CosEntitlement {
  const subscriptionStatus = user.subscriptionStatus || "free";
  const credits = safeCount(user.credits);
  const singleCredits = Math.min(safeCount(user.singleCredits), credits);
  const expiringCredits = Math.min(
    safeCount(user.expiringCredits),
    Math.max(0, credits - singleCredits),
  );
  const otherCredits = Math.max(0, credits - singleCredits - expiringCredits);
  const cosDailyPlanActive = user.cosDailyPlanActive === true;
  const cosDailyCreditsRemaining = cosDailyPlanActive
    ? safeCount(user.cosDailyCreditsRemaining)
    : 0;
  const cosDailyPlanValidThrough = user.cosDailyPlanValidThrough
    ? new Date(user.cosDailyPlanValidThrough).toISOString()
    : null;
  const cosDailyCreditsExpireAt = user.cosDailyCreditsExpireAt
    ? new Date(user.cosDailyCreditsExpireAt).toISOString()
    : null;
  const creditsExpireTime = expiringCredits > 0 ? timeValue(user.earliestCreditExpiresAt) : null;
  const common = {
    subscriptionStatus,
    credits,
    singleCredits,
    expiringCredits,
    creditsExpireAt: creditsExpireTime === null ? null : new Date(creditsExpireTime).toISOString(),
    cosDailyPlanActive,
    cosDailyPlanValidThrough,
    cosDailyCreditsRemaining,
    cosDailyCreditsExpireAt,
  };

  if (user.isRestricted === true) {
    return {
      ...common,
      hasAccess: false,
      canVerify: false,
      isUnlimited: false,
      remaining: 0,
      accessSource: "restricted",
      consumptionSource: "none",
    };
  }

  const isAdmin = user.role === "admin";
  const hasCosSubscription = user.cosCheckSubscription === true;
  const hasUnlimitedPlan = subscriptionStatus === "unlimited" || subscriptionStatus === "enterprise";
  const hasUnlimitedOverride = user.verificationLimit === -1;
  const hasCustomLimit = typeof user.verificationLimit === "number" && user.verificationLimit > 0;

  const accessSource: CosAccessSource = isAdmin
    ? "admin"
    : hasCosSubscription
      ? "cos_subscription"
      : hasUnlimitedOverride || hasCustomLimit
        ? "admin_limit"
        : hasUnlimitedPlan
          ? "plan"
          : credits > 0
            ? "credits"
            : cosDailyPlanActive
              ? "plan"
              : "none";

  const hasAccess = accessSource !== "none";
  if (!hasAccess) {
    return {
      ...common,
      hasAccess: false,
      canVerify: false,
      isUnlimited: false,
      remaining: 0,
      accessSource,
      consumptionSource: "none",
    };
  }

  const dailyLimit = normalizeDailyVerificationLimit(defaultDailyLimit);
  const isUnlimited =
    isAdmin ||
    hasCosSubscription ||
    hasUnlimitedPlan ||
    hasUnlimitedOverride ||
    (!cosDailyPlanActive && !hasCustomLimit && dailyLimit === -1);

  if (isUnlimited) {
    return {
      ...common,
      hasAccess: true,
      canVerify: true,
      isUnlimited: true,
      remaining: null,
      accessSource,
      consumptionSource: "unlimited",
    };
  }

  // A monthly CoS plan does not fall back to the free daily allowance after
  // its 10 paid daily credits have been used.
  const allowanceRemaining = hasCustomLimit
    ? Math.max(0, Math.floor(user.verificationLimit as number) - safeCount(user.totalVerificationsUsed))
    : cosDailyPlanActive
      ? 0
      : Math.max(
          0,
          dailyLimit -
            (user.lastVerificationDate === today ? safeCount(user.dailyVerificationsUsed) : 0),
        );

  const earliestCreditExpiry = timeValue(user.earliestCreditExpiresAt);
  const dailyCreditExpiry = timeValue(user.cosDailyCreditsExpireAt);
  const useDailyPlanFirst =
    cosDailyCreditsRemaining > 0 &&
    (expiringCredits === 0 ||
      (dailyCreditExpiry !== null &&
        earliestCreditExpiry !== null &&
        dailyCreditExpiry <= earliestCreditExpiry));
  const paidConsumptionSource: CosConsumptionSource =
    useDailyPlanFirst
      ? "cos_daily"
      : expiringCredits > 0
        ? "credits"
        : cosDailyCreditsRemaining > 0
          ? "cos_daily"
          : otherCredits > 0
            ? "credits"
            : singleCredits > 0
              ? "single"
              : "none";
  const remaining = credits + cosDailyCreditsRemaining + allowanceRemaining;

  return {
    ...common,
    hasAccess: true,
    canVerify: remaining > 0,
    isUnlimited: false,
    remaining,
    accessSource,
    consumptionSource:
      paidConsumptionSource !== "none"
        ? paidConsumptionSource
        : allowanceRemaining > 0
          ? hasCustomLimit
            ? "custom_limit"
            : "daily"
          : "none",
  };
}
