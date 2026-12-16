import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A minimal drizzle stand-in: records the WHERE condition of the last UPDATE and returns
// whatever rows the test says the database matched.
const captured = vi.hoisted(() => ({ where: undefined as unknown, rows: [] as unknown[] }));
vi.mock("../../db", () => ({
  db: {
    update: () => ({
      set: () => ({
        where: (condition: unknown) => {
          captured.where = condition;
          return { returning: async () => captured.rows };
        },
      }),
    }),
  },
}));

import { sponsorWatchRepository } from "../sponsorWatchRepository";
import { paidSubmissionRepository } from "../paidSubmissionRepository";

const rendered = () => new PgDialect().sqlToQuery(captured.where as Parameters<PgDialect["sqlToQuery"]>[0]);

beforeEach(() => {
  captured.where = undefined;
  captured.rows = [];
});

describe("sponsor watch writes", () => {
  it("cancelling only matches a watch that is still waiting", async () => {
    captured.rows = [{ id: "w1" }];
    expect(await sponsorWatchRepository.cancelSponsorWatch("w1")).toBe(true);
    const { params } = rendered();
    expect(params).toEqual(expect.arrayContaining(["w1", "pending_activation"]));
    expect(params).not.toContain("notified");
  });

  it("regression: cancelling a watch that already fired changes nothing and says so", async () => {
    captured.rows = []; // the guarded UPDATE matched no row
    expect(await sponsorWatchRepository.cancelSponsorWatch("w1")).toBe(false);
  });

  it("regression: marking notified cannot overwrite a cancelled watch", async () => {
    captured.rows = [];
    expect(await sponsorWatchRepository.markSponsorWatchNotified("w1")).toBe(false);
    const { params } = rendered();
    expect(params).toContain("pending_activation");
    expect(params).not.toContain("cancelled");
  });
});

describe("paid submission review writes", () => {
  it("reopening a review requires an undelivered report", async () => {
    captured.rows = [{ id: 5 }];
    await paidSubmissionRepository.updatePaidSubmissionReview(5, { reviewStatus: "pending" });
    expect(rendered().sql).toMatch(/"report_delivered" IS NOT TRUE/i);
  });

  it("staying on or moving to completed is not restricted by delivery", async () => {
    captured.rows = [{ id: 5 }];
    await paidSubmissionRepository.updatePaidSubmissionReview(5, { reviewStatus: "completed" });
    expect(rendered().sql).not.toMatch(/report_delivered/i);

    await paidSubmissionRepository.updatePaidSubmissionReview(5, { expertVerdict: "genuine" });
    expect(rendered().sql).not.toMatch(/report_delivered/i);
  });

  it("returns undefined when the guard matched nothing", async () => {
    captured.rows = [];
    expect(await paidSubmissionRepository.updatePaidSubmissionReview(5, { reviewStatus: "in_progress" })).toBeUndefined();
  });

  it("a customer resubmission is refused once the report is delivered", async () => {
    captured.rows = [];
    const result = await paidSubmissionRepository.updatePaidSubmissionForUser(
      5, "u1", { reviewStatus: "pending" }, { onlyIfReportUndelivered: true },
    );
    expect(result).toBeUndefined();
    expect(rendered().sql).toMatch(/"report_delivered" IS NOT TRUE/i);
  });

  it("without the option the owner-scoped update is unchanged", async () => {
    captured.rows = [{ id: 5 }];
    await paidSubmissionRepository.updatePaidSubmissionForUser(5, "u1", { additionalNotes: "x" });
    expect(rendered().sql).not.toMatch(/report_delivered/i);
  });
});
