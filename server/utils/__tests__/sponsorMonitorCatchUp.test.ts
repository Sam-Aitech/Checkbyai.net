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

  it("does not re-run for an older missed day once a later run has succeeded", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-30T10:00:00Z"), toFake: ["Date"] });
    try {
      // 28 Dec was missed, but the 30 Dec run loaded the latest register and covers it.
      mocks.where.mockResolvedValue([{ runDate: "2026-12-30" }, { runDate: "2026-12-29" }]);
      const { checkMissedJobsAndCatchUp } = await import("../sponsorMonitorJob");
      const runJob = vi.fn().mockResolvedValue({ success: true });
      await checkMissedJobsAndCatchUp("startup-catchup", {
        isExpectedPublishDay: vi.fn().mockResolvedValue(true),
        runJob,
      });
      expect(runJob).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);

  it("counts a weekend catch-up run as covering a missed Friday", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-09T10:00:00Z"), toFake: ["Date"] }); // Saturday
    try {
      mocks.where.mockResolvedValue([{ runDate: "2027-01-09" }]);
      const { checkMissedJobsAndCatchUp } = await import("../sponsorMonitorJob");
      const runJob = vi.fn().mockResolvedValue({ success: true });
      await checkMissedJobsAndCatchUp("backfill", {
        isExpectedPublishDay: vi.fn().mockResolvedValue(true),
        runJob,
      });
      expect(runJob).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);
});
