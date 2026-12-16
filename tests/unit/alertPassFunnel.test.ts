import { describe, expect, it, vi } from "vitest";

process.env.DIGEST_SIGNING_KEY ||= "test-digest-signing-key-for-unit-tests";

vi.mock("../../server/db", () => ({ db: {} }));
vi.mock("../../server/utils/resilientEmail", () => ({ sendEmailReliably: vi.fn() }));

import { buildWeeklySummaryEmail, unsubscribeToken, unsubscribeFreeWatch } from "../../server/services/freeWatch";
import { getTierConfig, getDeliverAfter, getWatchLimit, isChannelAllowed } from "@shared/planTiers";
import { getSubscriptionPlanTier, resolveStatusAfterPaidInvoice } from "../../server/services/checkoutFulfillment";

const base = {
  signupId: 7, organisationName: "Acme Ltd", fingerprint: "fp", status: "ACTIVE",
  lastChecked: "2026-12-01", weeklyRemovals: 12, changes: [] as Array<{ changeType: string; detectedAt: Date | null }>,
};

describe("free weekly Friday summary email", () => {
  it("states status, last checked date, removals, lateness, upgrade and unsubscribe links", () => {
    const { html, subject } = buildWeeklySummaryEmail(base);
    expect(subject).toContain("Friday summary");
    expect(html).toContain("Listed on the register");
    expect(html).toContain("2026-12-01");
    expect(html).toContain(">12<");
    expect(html).toContain("up to 7 days behind");
    expect(html).toContain("from=weekly_email&billing=yearly");
    expect(html).toContain(`/watch/unsubscribe?id=7&t=${unsubscribeToken(7)}`);
    expect(html).toContain("not affiliated with the Home Office");
    expect(html).not.toMatch(/\b(instant|real-time)\b/i);
    expect(html).not.toContain("Status change this week");
  });

  it("puts a status-change notice at the top when something changed", () => {
    const { html, subject } = buildWeeklySummaryEmail({ ...base, status: "REMOVED_REVOKED", changes: [{ changeType: "REMOVED_REVOKED", detectedAt: new Date() }] });
    expect(subject).toMatch(/^Status change/);
    expect(html.indexOf("Status change this week")).toBeLessThan(html.indexOf("Employer"));
    expect(html).toContain("no longer seen on the register");
  });

  it("rejects forged unsubscribe tokens without touching the database", async () => {
    expect(await unsubscribeFreeWatch(7, "x".repeat(32))).toBe(false);
    expect(await unsubscribeFreeWatch(7, "short")).toBe(false);
    expect(await unsubscribeFreeWatch(Number.NaN, unsubscribeToken(7))).toBe(false);
  });
});

describe("Alert Pass entitlements", () => {
  it("grants 3 employers, email + WhatsApp, next-morning timing", () => {
    expect(getWatchLimit("alert_pass")).toBe(3);
    expect(getTierConfig("alert_pass").alertTiming).toBe("next-morning");
    expect(isChannelAllowed("alert_pass", "whatsapp")).toBe(true);
    expect(isChannelAllowed("alert_pass", "sms")).toBe(false);
  });

  it("next-morning delivery is the next 08:00 UTC after the ~00:30 check", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T00:45:00Z"));
    expect(getDeliverAfter("alert_pass")?.toISOString()).toBe("2026-12-02T08:00:00.000Z");
    vi.setSystemTime(new Date("2026-12-02T09:00:00Z"));
    expect(getDeliverAfter("alert_pass")?.toISOString()).toBe("2026-12-03T08:00:00.000Z");
    vi.useRealTimers();
  });

  it("leaves legacy tiers unchanged", () => {
    expect(getWatchLimit("starter")).toBe(2);
    expect(getTierConfig("starter").alertTiming).toBe("same-day");
    expect(getWatchLimit("free")).toBe(1);
  });
});

describe("Alert Pass subscription lifecycle", () => {
  it("maps both billing cycles to the alert_pass status", () => {
    expect(getSubscriptionPlanTier("alert_pass_monthly")).toBe("alert_pass");
    expect(getSubscriptionPlanTier("alert_pass_yearly")).toBe("alert_pass");
  });

  it("restores alert_pass after a failed payment is paid, and leaves other statuses alone", () => {
    expect(resolveStatusAfterPaidInvoice("past_due", "alert_pass_yearly")).toBe("alert_pass");
    expect(resolveStatusAfterPaidInvoice("alert_pass", "alert_pass_yearly")).toBe("alert_pass");
    expect(resolveStatusAfterPaidInvoice("past_due", "unknown")).toBe("past_due");
  });

  it("keeps legacy plan mappings intact", () => {
    expect(getSubscriptionPlanTier("alert_annual")).toBe("starter");
    expect(getSubscriptionPlanTier("notification_pro")).toBe("pro");
  });
});

import { readFileSync } from "node:fs";
import { shouldDeferToQueuedDelivery } from "../../server/services/notificationEngine";

describe("Alert Pass deferred delivery", () => {
  it("the immediate engine path never sends for alert_pass, leaving it to the queued next-morning path", () => {
    expect(shouldDeferToQueuedDelivery("alert_pass")).toBe(true);
    for (const t of ["starter", "pro", "unlimited", "enterprise"]) expect(shouldDeferToQueuedDelivery(t)).toBe(false);
  });

  it("the signup table migration is journaled", () => {
    const journal = readFileSync("migrations/meta/_journal.json", "utf8");
    expect(journal).toContain("0035_free_watch_signups");
    expect(readFileSync("migrations/0035_free_watch_signups.sql", "utf8")).toContain("CREATE TABLE IF NOT EXISTS \"free_watch_signups\"");
  });
});
