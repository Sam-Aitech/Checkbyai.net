import { describe, it, expect, vi, beforeEach } from "vitest";

const { sendViaResend } = vi.hoisted(() => ({
  sendViaResend: vi.fn(async (..._args: unknown[]) => ({ success: true })),
}));

vi.mock("../../utils/notificationDispatcher", () => ({ sendViaResend }));
vi.mock("../../middleware/roleGuard", () => ({ requireRole: vi.fn(() => (_q: any, _r: any, n: any) => n()) }));
vi.mock("../../middleware/adminAudit", () => ({ auditBefore: vi.fn(() => (_q: any, _r: any, n: any) => n()) }));
vi.mock("../../utils/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { recordSearchRequest, resetMetrics, getMetrics } from "../monitoringService";

const flush = () => new Promise((r) => setImmediate(r));

describe("monitoringService slow search alert", () => {
  beforeEach(() => {
    process.env.ADMIN_EMAIL = "admin@example.test";
    sendViaResend.mockClear();
    resetMetrics();
  });

  it("does not alert on a single slow request (cold start) below the minimum sample size", async () => {
    recordSearchRequest(true, 2432);
    await flush();
    expect(sendViaResend).not.toHaveBeenCalled();
  });

  it("alerts once the recent window has enough samples and averages above the threshold", async () => {
    for (let i = 0; i < 20; i++) recordSearchRequest(true, 2500);
    await flush();
    expect(sendViaResend).toHaveBeenCalledTimes(1);
    expect(sendViaResend.mock.calls[0][1]).toContain("SEARCH_SLOW_RESPONSE_TIME");
  });

  it("recovers: old slow samples age out of the window instead of poisoning the average forever", () => {
    for (let i = 0; i < 20; i++) recordSearchRequest(true, 5000);
    for (let i = 0; i < 100; i++) recordSearchRequest(true, 50);
    expect(getMetrics().avgSearchResponseTime).toBeLessThan(100);
  });
});
