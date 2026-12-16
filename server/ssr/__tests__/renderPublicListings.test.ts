import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({
  rows: [] as any[], predicates: [] as any[], offset: 0, fail: false,
}));
vi.mock("../../db", () => ({
  db: {
    select: () => {
      const q: any = {
        from: () => q, leftJoin: () => q,
        where: (p: any) => { state.predicates.push(p); return q; },
        orderBy: () => q, limit: () => q,
        offset: (n: number) => { state.offset = n; return q; },
        then: (resolve: any, reject: any) =>
          (state.fail ? Promise.reject(new Error("DB unavailable")) : Promise.resolve(state.rows)).then(resolve, reject),
      };
      return q;
    },
  },
}));
vi.mock("../../utils/redisClient", () => ({ cacheGet: async () => null, cacheSet: async () => true }));
import { renderPublicListing, listingPage } from "../renderPublicListings";

describe("Public register HTML", () => {
  beforeEach(() => {
    state.rows = [];
    state.predicates = [];
    state.offset = 0;
    state.fail = false;
  });

  it("escapes actual employer fields and provides ordinary archive and page links", async () => {
    state.rows = Array.from({ length: 51 }, (_, i) => ({
      id: i + 1, name: "<script> & Employer", status: "REMOVED_REVOKED",
      town: '<img src=x onerror="boom">', route: "Worker",
    }));
    const html = await renderPublicListing("/sponsors", { page: "2", status: "REMOVED_REVOKED" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html.match(/<tr>/g)).toHaveLength(51); // header plus 50 rows
    expect(html).toContain('href="/sponsor/1/script-employer"');
    expect(html).toContain('href="/sponsors?status=REMOVED_REVOKED&amp;page=3"');
    expect(html).toContain('href="/sponsors?status=GRACE_PERIOD"');
    expect(state.offset).toBe(50);
  });

  it("only renders recent non-test register observations, with detail links", async () => {
    state.rows = [{ id: 7, name: "Example Ltd", type: "REMOVED", date: "2026-11-22", previous: "A", current: null }];
    const html = await renderPublicListing("/sponsor-changes", {});
    expect(html).toContain('href="/sponsor/7/example-ltd"');
    expect(html).toContain("2026-11-22");
    const predicate = new PgDialect().sqlToQuery(state.predicates[0]);
    expect(predicate.sql).toContain("is_test");
    expect(predicate.params[0]).toBe(false);
    expect(String(predicate.params[1])).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("clamps page offsets and rejects malformed page values", () => {
    expect(listingPage("9999999999")).toBe(100_000);
    for (const page of ["2oops", "-1", ["2"], {}, "0", undefined]) expect(listingPage(page)).toBe(1);
  });

  it("fails explicitly rather than passing off a data error as an empty register", async () => {
    state.fail = true;
    await expect(renderPublicListing("/sponsors", {})).rejects.toThrow("DB unavailable");
  });
});
