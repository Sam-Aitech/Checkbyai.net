import { describe, it, expect, vi, beforeEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const dbMock = vi.hoisted(() => {
  const state: { records: any[] } = { records: [] };
  return {
    state,
    execute: vi.fn(),
    select: vi.fn(() => ({ from: () => ({ where: async () => state.records }) })),
  };
});

vi.mock("../../db", () => ({ db: { select: dbMock.select, execute: dbMock.execute } }));

import {
  rebuildSponsorIndex,
  getIndexData,
  searchSponsors,
  searchSponsorsFallback,
  searchRevokedSponsors,
} from "../sponsorSearch";

const rec = (id: number, name: string, town: string | null, status = "ACTIVE") => ({
  id,
  fingerprint: `fp-${id}`,
  organisationName: name,
  townCity: town,
  typeRating: "A rating",
  route: "Skilled Worker",
  status,
  grantedAt: null,
  removedAt: null,
  historicalNames: [],
});

const toQuery = (sqlObj: unknown) => new PgDialect().sqlToQuery(sqlObj as any);

describe("sponsorSearch index and search (performance pass)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMock.state.records = [
      rec(1, "Acme Care Ltd", "Leeds"),
      rec(2, "Acme Health Group", "York"),
      rec(3, "Acme Foods", null),
    ];
  });

  it("memoizes getIndexData until the index is rebuilt", async () => {
    await rebuildSponsorIndex();
    const first = getIndexData();
    expect(first).toHaveLength(3);
    expect(first[0]).toMatchObject({ id: 1, n: "Acme Care Ltd", c: "Leeds", s: "ACTIVE" });
    expect(getIndexData()).toBe(first); // same reference: no per-call rebuild of the projection

    dbMock.state.records = [rec(9, "Brand New Co", "Bath")];
    await rebuildSponsorIndex();
    const second = getIndexData();
    expect(second).not.toBe(first);
    expect(second.map((e) => e.id)).toEqual([9]);
  });

  it("returns an empty page for a blank query instead of fuzzy-matching everything", async () => {
    await rebuildSponsorIndex();
    expect(searchSponsors("   ")).toEqual({ results: [], total: 0, page: 1, totalPages: 1 });
  });

  it("clamps the page size to 50 even when a direct caller asks for more", async () => {
    dbMock.state.records = Array.from({ length: 120 }, (_, i) => rec(i + 1, `Acme Number ${i + 1}`, "Leeds"));
    await rebuildSponsorIndex();
    const out = searchSponsors("acme", { limit: 500 })!;
    expect(out.results.length).toBeLessThanOrEqual(50);
    expect(out.totalPages).toBeGreaterThan(1);
  });

  it("filters by town case-insensitively with surrounding spaces, and ignores a blank town", async () => {
    await rebuildSponsorIndex();
    const leeds = searchSponsors("acme", { town: "  LEEDS " })!;
    expect(leeds.results.map((r) => r.id)).toEqual([1]);
    const blank = searchSponsors("acme", { town: "   " })!;
    expect(blank.total).toBe(3);
  });

  it("fallback search uses one database roundtrip and reads the total from the first row", async () => {
    dbMock.execute.mockResolvedValue({
      rows: [
        { id: 1, fingerprint: "a", organisationName: "Acme", townCity: null, typeRating: null, route: null, status: "ACTIVE", grantedAt: null, removedAt: null, historicalNames: [], match_score: 0.9, total: "7" },
      ],
    });
    const out = await searchSponsorsFallback("acme", { limit: 500, page: 0 });
    expect(dbMock.execute).toHaveBeenCalledTimes(1);
    expect(out.total).toBe(7);
    expect(out.page).toBe(1);
    const q = toQuery(dbMock.execute.mock.calls[0][0]);
    expect(q.sql).toContain("COUNT(*) OVER()");
    expect(q.sql).toContain("array_to_string");
    expect(q.params).toContain(50); // LIMIT clamped from 500
    expect(q.params).not.toContain(500);
  });

  it("revoked-sponsor search clamps its limit and matches historical names via the indexed expression", async () => {
    dbMock.execute.mockResolvedValue({ rows: [] });
    await searchRevokedSponsors("acme", 500);
    const q = toQuery(dbMock.execute.mock.calls[0][0]);
    expect(q.params).toContain(50);
    expect(q.sql).toContain("array_to_string");
  });
});
