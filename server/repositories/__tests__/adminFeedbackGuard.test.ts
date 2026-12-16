import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  set: undefined as Record<string, unknown> | undefined,
  where: undefined as unknown,
  rows: [] as unknown[],
}));
vi.mock("../../db", () => ({
  db: {
    update: () => ({
      set: (fields: Record<string, unknown>) => {
        captured.set = fields;
        return {
          where: (condition: unknown) => {
            captured.where = condition;
            return { returning: async () => captured.rows };
          },
        };
      },
    }),
  },
}));

import { verificationRepository } from "../verificationRepository";
import { checkAdminDecision, isFinalDecision } from "../../utils/adminDecision";

const rendered = () => new PgDialect().sqlToQuery(captured.where as Parameters<PgDialect["sqlToQuery"]>[0]);
const feedback = {
  adminStatus: "approved",
  adminFeedback: null,
  adminReviewedBy: "admin1",
  adminReviewedAt: new Date("2026-01-01T00:00:00Z"),
  accuracyScore: null,
};

beforeEach(() => {
  captured.set = undefined;
  captured.where = undefined;
  captured.rows = [];
});

describe("applyAdminFeedback", () => {
  it("only matches a row still in the state the admin saw", async () => {
    captured.rows = [{ id: 9 }];
    await verificationRepository.applyAdminFeedback(9, feedback, { adminStatus: "pending", reviewState: "pending_review" }, true);
    const { sql, params } = rendered();
    expect(sql.match(/IS NOT DISTINCT FROM/gi)).toHaveLength(2);
    expect(params).toEqual(expect.arrayContaining([9, "pending", "pending_review"]));
  });

  it("treats a missing state (legacy row) as NULL rather than skipping the check", async () => {
    captured.rows = [{ id: 9 }];
    await verificationRepository.applyAdminFeedback(9, feedback, { adminStatus: undefined, reviewState: null }, true);
    expect(rendered().params).toEqual(expect.arrayContaining([null]));
  });

  it("regression: the loser of a two-admin race matches no row and gets undefined", async () => {
    captured.rows = [];
    const result = await verificationRepository.applyAdminFeedback(
      9, feedback, { adminStatus: "pending", reviewState: "pending_review" }, true,
    );
    expect(result).toBeUndefined();
  });

  it("a Genuine/Fake decision moves the result to admin_final in the same statement", async () => {
    captured.rows = [{ id: 9 }];
    await verificationRepository.applyAdminFeedback(9, feedback, { adminStatus: "pending", reviewState: "pending_review" }, true);
    expect(captured.set).toMatchObject({
      adminStatus: "approved",
      reviewState: "admin_final",
      pendingReason: null,
      needsMoreInfo: false,
    });
  });

  it("a non-final write leaves the review state untouched", async () => {
    captured.rows = [{ id: 9 }];
    await verificationRepository.applyAdminFeedback(
      9, { ...feedback, adminStatus: "pending" }, { adminStatus: "pending", reviewState: "pending_review" }, false,
    );
    expect(captured.set).not.toHaveProperty("reviewState");
    expect(captured.set).not.toHaveProperty("needsMoreInfo");
  });
});

describe("checkAdminDecision", () => {
  it("regression: a final decision cannot be reset to pending", () => {
    const result = checkAdminDecision({ reviewState: "admin_final", adminStatus: "approved" }, "pending");
    expect(result.ok).toBe(false);
  });

  it("a final decision can still be corrected to Genuine or Fake", () => {
    for (const next of ["approved", "fake"] as const) {
      expect(checkAdminDecision({ reviewState: "admin_final", adminStatus: "fake" }, next).ok).toBe(true);
    }
  });

  it("an undecided result accepts any status, including legacy rows with no review state", () => {
    for (const reviewState of ["pending_review", "auto_final", null, undefined]) {
      for (const next of ["pending", "approved", "fake"] as const) {
        expect(checkAdminDecision({ reviewState, adminStatus: "pending" }, next).ok).toBe(true);
      }
    }
  });

  it("only Genuine and Fake are final decisions", () => {
    expect(isFinalDecision("approved")).toBe(true);
    expect(isFinalDecision("fake")).toBe(true);
    expect(isFinalDecision("pending")).toBe(false);
  });
});
