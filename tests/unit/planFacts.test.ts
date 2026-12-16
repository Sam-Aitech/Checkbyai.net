import { describe, expect, it } from "vitest";
import { ALERT_PLANS_ANNUAL, ALERT_PLANS_MONTHLY } from "../../client/src/lib/alertPlans";
import { HOME_FAQ } from "../../client/src/lib/homeFaq";
import { parseGbp, RETURN_POLICY } from "../../client/src/lib/productSchema";
import { ALERT_TIMING_COPY } from "@shared/planTiers";

// These modules are deliberately NOT mocked: the point is that the FAQ, the plan cards, the tier
// schedule and the legal return window cannot drift apart again.
const plans = [...ALERT_PLANS_ANNUAL, ...ALERT_PLANS_MONTHLY];
const faqText = HOME_FAQ.map((f) => `${f.q}\n${f.a}`).join("\n");

describe("plan data", () => {
  it("has three plans with plain GBP prices", () => {
    expect(plans.map((p) => p.packageType)).toEqual(["alert_pass_yearly", "alert_pass_monthly", "notification_pro"]);
    for (const p of plans) expect(parseGbp(p.price), p.name).not.toBeNull();
  });

  it("describes timing exactly as the tier schedule does", () => {
    const text = (p: (typeof plans)[number]) => `${p.description} ${p.features.join(" ")}`;
    const [yearly, monthly, monthlyPro] = plans;
    expect(text(yearly)).toMatch(/next-morning/i);
    expect(text(monthly)).toMatch(/next-morning/i);
    expect(text(monthlyPro)).toContain("07:00");
    expect(text(monthlyPro)).toContain("19:00");
    expect(ALERT_TIMING_COPY.alert_pass).toMatch(/next-morning/i);
    expect(ALERT_TIMING_COPY.pro).toContain("07:00");
  });
});

describe("home FAQ", () => {
  it("has six questions with unique ids", () => {
    expect(HOME_FAQ).toHaveLength(6);
    expect(new Set(HOME_FAQ.map((f) => f.id)).size).toBe(6);
  });

  it("only quotes prices that exist on a plan card", () => {
    const known = new Set(plans.map((p) => parseGbp(p.price)));
    const quoted = [...faqText.matchAll(/£(\d+(?:\.\d{2})?)/g)].map((m) => m[1]);
    expect(quoted.length).toBeGreaterThan(0);
    for (const price of quoted) expect(known.has(price), `£${price} is not a plan price`).toBe(true);
  });

  it("only names plans that exist", () => {
    const names = plans.map((p) => p.name);
    for (const match of faqText.matchAll(/Alert Pass(?: Pro)?(?: \((?:Annual|Monthly)\))?/g)) {
      expect(names.some((n) => n.startsWith(match[0])), `"${match[0]}" is not a plan name`).toBe(true);
    }
  });

  it("states the refund window from the legal return policy, not a different one", () => {
    const refund = HOME_FAQ.find((f) => f.id === "refunds")!;
    expect(refund.a).toContain(`${RETURN_POLICY.merchantReturnDays} days`);
    expect(refund.a).not.toMatch(/30[- ]day|no questions asked/i);
  });

  it("repeats the real digest times", () => {
    expect(faqText).toContain("00:30 UTC");
    expect(faqText).toContain("next morning");
    expect(faqText).toContain("07:00");
  });

  it("never promises instant or real-time alerts", () => {
    expect(faqText).not.toMatch(/\b(instant|real-time|the moment|within minutes|same-day)\b/i);
  });
});

import { ALERT_PLAN_FACTS } from "../../client/src/lib/alertPlans";

describe("comparison facts", () => {
  const featureText = (type: (typeof plans)[number]["packageType"]) => {
    const plan = plans.find((p) => p.packageType === type)!;
    return `${plan.description} ${plan.features.join(" ")}`;
  };

  it("covers every plan exactly once", () => {
    expect(Object.keys(ALERT_PLAN_FACTS).sort()).toEqual(plans.map((p) => p.packageType).sort());
  });

  it.each(plans.map((p) => [p.packageType] as const))("%s: companies match the plan text", (type) => {
    const facts = ALERT_PLAN_FACTS[type];
    expect(featureText(type)).toMatch(new RegExp(`\\b${facts.companies} (compan|employer)`));
  });

  it.each(plans.map((p) => [p.packageType] as const))("%s: schedule is the tier schedule", (type) => {
    const facts = ALERT_PLAN_FACTS[type];
    const tier = type.endsWith("pro") ? "pro" : "alert_pass";
    expect(facts.schedule).toBe(ALERT_TIMING_COPY[tier]);
  });

  it.each(plans.map((p) => [p.packageType] as const))("%s: channels and history appear in the plan text", (type) => {
    const facts = ALERT_PLAN_FACTS[type];
    const text = featureText(type);
    expect(text).toContain(facts.channels.join(" + "));
    if (facts.historyDays > 0) expect(text).toContain(`${facts.historyDays}-day change history`);
  });

  it("only monthly Pro includes CoS checks, as the plan text says", () => {
    expect(ALERT_PLAN_FACTS.notification_pro.cosChecksPerMonth).toBe(5);
    expect(featureText("notification_pro")).toContain("5 CoS");
    for (const type of ["alert_pass_yearly", "alert_pass_monthly"] as const) {
      expect(ALERT_PLAN_FACTS[type].cosChecksPerMonth).toBe(0);
    }
  });

  it("Alert Pass renews yearly or monthly", () => {
    expect(ALERT_PLAN_FACTS.alert_pass_yearly.billing).toMatch(/renews yearly/i);
    expect(ALERT_PLAN_FACTS.alert_pass_monthly.billing).toMatch(/renews monthly/i);
  });
});
