import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "../../shared/safeRedirect";
import {
  COS_PLAN_TYPES,
  buildLoginUrl,
  cosPricingReturnPath,
  parsePlanParam,
} from "../../client/src/lib/loginRedirect";

// A visitor who taps "Login to Purchase" must come back to the plan they chose, not land on
// another product page. These tests pin the helper that builds that return trip.

describe("buildLoginUrl", () => {
  it("sends the visitor to login with the return path encoded", () => {
    expect(buildLoginUrl("/cos-pricing?plan=starter")).toBe("/login?redirect=%2Fcos-pricing%3Fplan%3Dstarter");
    expect(buildLoginUrl("/cos-pricing")).toBe("/login?redirect=%2Fcos-pricing");
  });

  it.each([
    ["protocol-relative", "//evil.example/steal"],
    ["absolute URL", "https://evil.example/steal"],
    ["backslash host", "/\\evil.example"],
    ["control character", "/\tevil.example"],
    ["no leading slash", "cos-pricing"],
    ["empty", ""],
    ["encoded double slash", "/%2F%2Fevil.example"],
  ])("falls back to a bare /login for an unsafe %s return path", (_label, unsafe) => {
    expect(buildLoginUrl(unsafe)).toBe("/login");
  });
});

describe("login redirect round trip (real safeRedirectPath, no mocks)", () => {
  it("login.tsx reads back exactly the path the pricing page sent", () => {
    const sent = cosPricingReturnPath("starter");
    const url = new URL(buildLoginUrl(sent), "https://app.invalid");
    // login.tsx does: safeRedirectPath(new URLSearchParams(search).get("redirect"))
    expect(safeRedirectPath(url.searchParams.get("redirect"))).toBe("/cos-pricing?plan=starter");
  });
});

describe("parsePlanParam", () => {
  it.each(COS_PLAN_TYPES)("accepts the real plan %s", (plan) => {
    expect(parsePlanParam(`?plan=${plan}`)).toBe(plan);
  });

  it.each([
    ["unknown value", "?plan=evil"],
    ["empty value", "?plan="],
    ["no plan key", "?utm=x"],
    ["contact-sales plan is not highlightable", "?plan=enterprise"],
    ["wrong case", "?plan=Starter"],
    ["script injection attempt", "?plan=%3Cscript%3Ealert(1)%3C%2Fscript%3E"],
    ["empty search", ""],
  ])("ignores %s", (_label, search) => {
    expect(parsePlanParam(search)).toBeNull();
  });

  it("uses the first plan value when the key is repeated", () => {
    expect(parsePlanParam("?plan=pro&plan=starter")).toBe("pro");
  });
});

describe("cosPricingReturnPath", () => {
  it("returns the pricing page with the chosen plan", () => {
    expect(cosPricingReturnPath("unlimited")).toBe("/cos-pricing?plan=unlimited");
  });

  it("returns the bare pricing page when no plan is chosen or the plan is unknown", () => {
    expect(cosPricingReturnPath(undefined)).toBe("/cos-pricing");
    expect(cosPricingReturnPath("enterprise")).toBe("/cos-pricing");
    expect(cosPricingReturnPath("evil")).toBe("/cos-pricing");
  });
});
