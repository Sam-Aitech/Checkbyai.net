import { safeRedirectPath } from "@shared/safeRedirect";

/**
 * Return-trip helpers for the purchase journey: a visitor who taps "Login to Purchase" is sent to
 * login with a safe `redirect`, and comes back to the pricing page with the plan they chose
 * highlighted (never auto-checked-out). The login page already honours `redirect` through
 * `safeRedirectPath`; this module only builds and reads the values on each side of that trip.
 */

/** Plans that can be highlighted on return. Enterprise is contact-sales, so it is not one of them. */
export const COS_PLAN_TYPES = ["cos_check_single", "starter", "pro", "unlimited"] as const;
export type CosPlanType = (typeof COS_PLAN_TYPES)[number];

export function isCosPlanType(value: unknown): value is CosPlanType {
  return typeof value === "string" && (COS_PLAN_TYPES as readonly string[]).includes(value);
}

/** Reads `?plan=` from a query string. Only a known plan is returned; anything else is ignored. */
export function parsePlanParam(search: string): CosPlanType | null {
  const value = new URLSearchParams(search).get("plan");
  return isCosPlanType(value) ? value : null;
}

/** Where the buyer should land after login: pricing, with the chosen plan when it is a real one. */
export function cosPricingReturnPath(plan?: string): string {
  return isCosPlanType(plan) ? `/cos-pricing?plan=${plan}` : "/cos-pricing";
}

/** `/login?redirect=<path>`, or a bare `/login` if the path is not a safe same-origin path. */
export function buildLoginUrl(returnPath: string): string {
  const safe = safeRedirectPath(returnPath);
  return safe ? `/login?redirect=${encodeURIComponent(safe)}` : "/login";
}
