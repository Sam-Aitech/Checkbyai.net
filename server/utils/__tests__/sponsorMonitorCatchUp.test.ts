import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  where: vi.fn(),
  sendAdminAlert: vi.fn(),
}));

vi.mock("../../db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: mocks.where,
      }),
    }),
  },
}));
vi.mock("../adminAlert", () => ({ sendAdminAlert: mocks.sendAdminAlert }));

describe("Sponsor Monitor automatic catch-up", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    mocks.where.mockResolvedValue([]);
  });

  it("runs repeated missed-job catch-ups without routine admin emails", async () => {
    const { checkMissedJobsAndCatchUp } = await import("../sponsorMonitorJob");
    const runJob = vi.fn().mockResolvedValue({ success: true });
    const dependencies = {
      isExpectedPublishDay: vi.fn().mockResolvedValue(true),
      runJob,
    };

    await checkMissedJobsAndCatchUp("backfill", dependencies);
    await checkMissedJobsAndCatchUp("backfill", dependencies);

    expect(runJob).toHaveBeenCalledTimes(2);
    expect(runJob).toHaveBeenCalledWith("backfill", true);
    expect(mocks.sendAdminAlert).not.toHaveBeenCalled();
  }, 15_000);
});
