import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dbExecute: vi.fn(),
  getPendingReviewQueue: vi.fn(),
  sendEmailReliably: vi.fn(),
}));

vi.mock("../../db", () => ({ db: { execute: mocks.dbExecute } }));
vi.mock("../../storage", () => ({ storage: { getPendingReviewQueue: mocks.getPendingReviewQueue } }));
vi.mock("../../utils/resilientEmail", () => ({ sendEmailReliably: mocks.sendEmailReliably }));
vi.mock("../../utils/appUrl", () => ({ getAppUrl: () => "https://checkbyai.net" }));
vi.mock("../../utils/emailTemplates", () => ({ esc: (value: string) => value }));
vi.mock("../../utils/brandedEmails", () => ({
  buildAdminPendingReviewEmail: vi.fn(),
  buildResultReadyEmail: vi.fn(),
  renderBrandedEmail: (args: { title: string; bodyHtml: string }) => `${args.title}${args.bodyHtml}`,
}));
vi.mock("../socketGateway", () => ({ emitToUser: vi.fn() }));

function queryText(query: any): string {
  return JSON.stringify(query.queryChunks ?? query).toLowerCase();
}

describe("remindStalePendingReviews", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv("ADMIN_EMAIL", "admin@example.test");
    mocks.getPendingReviewQueue.mockResolvedValue([{
      id: 123,
      userEmail: "customer@example.test",
      pendingReason: "suspicious",
      verifiedAt: new Date("2026-10-01T00:00:00Z"),
    }]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("releases the reminder marker after provider failure so a later sweep can retry", async () => {
    mocks.dbExecute
      .mockResolvedValueOnce({ rows: [{ session_id: "review-reminder:123" }] })
      .mockResolvedValueOnce({ rows: [] });
    mocks.sendEmailReliably.mockResolvedValue(false);
    const { remindStalePendingReviews } = await import("../reviewNotifications");

    const sentCount = await remindStalePendingReviews(new Date("2026-10-01T03:00:00Z"));

    expect(sentCount).toBe(0);
    expect(mocks.dbExecute).toHaveBeenCalledTimes(2);
    expect(queryText(mocks.dbExecute.mock.calls[0][0])).toContain("returning session_id");
    expect(queryText(mocks.dbExecute.mock.calls[1][0])).toContain("delete from processed_checkouts");
  });

  it("keeps the marker after the provider accepts the reminder", async () => {
    mocks.dbExecute.mockResolvedValueOnce({ rows: [{ session_id: "review-reminder:123" }] });
    mocks.sendEmailReliably.mockResolvedValue(true);
    const { remindStalePendingReviews } = await import("../reviewNotifications");

    const sentCount = await remindStalePendingReviews(new Date("2026-10-01T03:00:00Z"));

    expect(sentCount).toBe(1);
    expect(mocks.dbExecute).toHaveBeenCalledTimes(1);
  });
});
