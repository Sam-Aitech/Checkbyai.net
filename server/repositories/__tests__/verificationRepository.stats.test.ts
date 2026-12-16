import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({ queries: [] as Array<{ table: any; where: any }> }));

vi.mock("drizzle-orm", () => ({
  and: (...args: any[]) => ({ op: "and", args }),
  count: () => ({ op: "count" }),
  desc: (col: any) => ({ op: "desc", col }),
  eq: (col: any, val: any) => ({ op: "eq", col: col?.name ?? col, val }),
  getTableColumns: vi.fn(),
  gte: (col: any, val: any) => ({ op: "gte", col: col?.name ?? col, val }),
  inArray: (col: any, val: any[]) => ({ op: "inArray", col: col?.name ?? col, val }),
  isNull: (col: any) => ({ op: "isNull", col: col?.name ?? col }),
  sql: vi.fn(),
}));

vi.mock("@shared/schema", () => ({
  trustedPatterns: { __table: "trustedPatterns", status: { name: "status" } },
  verificationResults: {
    __table: "verificationResults",
    verifiedAt: { name: "verifiedAt" },
    deletedAt: { name: "deletedAt" },
    result: { name: "result" },
  },
  verificationAuditLog: {},
  users: {
    __table: "users",
    deletedAt: { name: "deletedAt" },
    subscriptionStatus: { name: "subscriptionStatus" },
  },
}));

vi.mock("../../db", () => ({
  db: {
    select: () => ({
      from: (table: any) => ({
        where: async (where: any) => {
          captured.queries.push({ table, where });
          const flatten = (node: any): any[] =>
            node?.op === "and" ? node.args.flatMap(flatten) : [node];
          const terms = flatten(where);

          if (table.__table === "trustedPatterns") return [{ count: 4 }];
          if (table.__table === "users") {
            return [{ count: terms.some((term) => term.op === "inArray") ? 2 : 7 }];
          }
          const result = terms.find((term) => term.op === "eq" && term.col === "result")?.val;
          if (result === "genuine") return [{ count: 5 }];
          if (result === "suspicious") return [{ count: 2 }];
          return [{ count: 9 }];
        },
      }),
    }),
  },
}));

import { VerificationRepository } from "../verificationRepository";

function flatten(node: any): any[] {
  return node?.op === "and" ? node.args.flatMap(flatten) : [node];
}

describe("VerificationRepository.getStats", () => {
  beforeEach(() => {
    captured.queries = [];
  });

  it("counts only active users and active paid users, with real daily verdict counts", async () => {
    const stats = await new VerificationRepository().getStats();

    expect(stats).toEqual({
      trustedPatterns: 4,
      verificationsToday: 9,
      genuineVerified: 5,
      suspiciousDetected: 2,
      totalUsers: 7,
      proUsers: 2,
    });

    const userQueries = captured.queries.filter(({ table }) => table.__table === "users");
    expect(userQueries).toHaveLength(2);
    for (const query of userQueries) {
      expect(flatten(query.where)).toContainEqual({ op: "isNull", col: "deletedAt" });
    }
    expect(flatten(userQueries[1].where)).toContainEqual({
      op: "inArray",
      col: "subscriptionStatus",
      val: ["starter", "pro", "unlimited", "enterprise"],
    });

    const verificationQueries = captured.queries.filter(({ table }) => table.__table === "verificationResults");
    for (const query of verificationQueries) {
      expect(flatten(query.where)).toContainEqual({ op: "isNull", col: "deletedAt" });
    }
  });
});
