import { describe, it, expect, vi } from "vitest";
import { ensureCosReviewSchema, COS_REVIEW_SCHEMA_SQL } from "../cosReviewSchema";

describe("additive CoS schema reconciliation", () => {
  it("commits only reviewed fields atomically before ORM queries", async () => {
    const query = vi.fn().mockResolvedValue({});
    await ensureCosReviewSchema({ query });
    expect(query.mock.calls[0][0]).toBe("BEGIN");
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    const ddl = COS_REVIEW_SCHEMA_SQL.join("\n");
    expect(ddl).not.toMatch(/\bDROP\b|\bTRUNCATE\b/i);
    expect(ddl).not.toMatch(/\bSET\s+credits\s*=/i);
    expect(ddl).toContain("single_credits");
    expect(ddl).toContain("paid_submissions");
    expect(ddl).toContain("IF NOT EXISTS");
    expect(ddl).toContain("LEAST(COALESCE(u.credits,0)");
    expect(ddl).toContain("ON CONFLICT (key) DO NOTHING");
    expect(ddl).toContain("IF FOUND");
  });
  it("rolls back and fails closed on a required schema error", async () => {
    const query = vi.fn().mockResolvedValue({});
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("DDL permission denied"));
    await expect(ensureCosReviewSchema({ query })).rejects.toThrow("DDL permission denied");
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(query.mock.calls.map(c => c[0])).not.toContain("COMMIT");
  });
});
