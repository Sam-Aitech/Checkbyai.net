import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { registerSponsorPageRoutes } from "../sponsorPages";

const dbState = {
  selectRows: [] as any[],
  capturedOrderBy: null as any,
  capturedWhere: null as any,
};

vi.mock("../../db", () => {
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn((whereClause: any) => {
          dbState.capturedWhere = whereClause;
          return {
            orderBy: vi.fn((orderByClause: any) => {
              dbState.capturedOrderBy = orderByClause;
              return {
                limit: vi.fn(() => Promise.resolve(dbState.selectRows)),
              };
            }),
          };
        }),
      })),
    })),
    execute: vi.fn(() => Promise.resolve({ rows: [] })),
  };
  return { db };
});

vi.mock("../../utils/redisClient", () => ({
  cacheGet: vi.fn(() => Promise.resolve(null)),
  cacheSet: vi.fn(() => Promise.resolve(true)),
}));

vi.mock("../../utils/appUrl", () => ({
  getAppUrl: () => "http://localhost:3000",
}));

vi.mock("../../utils/sponsorSearch", () => ({
  ensureIndexReady: vi.fn(() => Promise.resolve()),
  getIndexData: vi.fn(() => []),
  getIndexVersion: vi.fn(() => 1),
}));

describe("GET /api/sponsors/search-index.json", () => {
  const entry = (id: number, n: string) => ({ id, n, c: null, r: null, t: null, s: "ACTIVE" });

  /** A fresh module is a restarted server: its index version starts again from 1. */
  async function restartedServer(data: unknown[]) {
    vi.resetModules();
    const search = await import("../../utils/sponsorSearch");
    vi.mocked(search.getIndexData).mockReturnValue(data as any);
    const { registerSponsorPageRoutes: register } = await import("../sponsorPages");
    const server = express();
    register(server);
    return server;
  }

  it("keeps the same ETag across a restart when the data is the same", async () => {
    const etag = (await request(await restartedServer([entry(1, "Acme")])).get("/api/sponsors/search-index.json")).headers.etag;
    const again = await request(await restartedServer([entry(1, "Acme")]))
      .get("/api/sponsors/search-index.json").set("If-None-Match", etag);
    expect(again.status).toBe(304);
  });

  it("never answers 304 for changed data, even though the version number repeats", async () => {
    const etag = (await request(await restartedServer([entry(1, "Acme")])).get("/api/sponsors/search-index.json")).headers.etag;
    const changed = await request(await restartedServer([entry(1, "Acme"), entry(2, "Beta")]))
      .get("/api/sponsors/search-index.json").set("If-None-Match", etag);
    expect(changed.status).toBe(200);
    expect(changed.body.data).toHaveLength(2);
  });
});

describe("sponsorPages routes", () => {
  let app: express.Express;

  beforeEach(() => {
    dbState.selectRows = [];
    dbState.capturedOrderBy = null;
    dbState.capturedWhere = null;
    vi.clearAllMocks();

    app = express();
    app.use(express.json());
    registerSponsorPageRoutes(app);
  });

  describe("GET /api/sponsors/recently-revoked", () => {
    it("fetches recently revoked sponsors sorted with NULLS LAST", async () => {
      dbState.selectRows = [
        {
          id: 10,
          currentName: "Revoked Corp A",
          townCity: "London",
          route: "Skilled Worker",
          removedAt: "2026-07-20T00:00:00.000Z",
        },
        {
          id: 5,
          currentName: "Revoked Corp B",
          townCity: "Manchester",
          route: "Skilled Worker",
          removedAt: "2026-07-19T00:00:00.000Z",
        },
      ];

      const res = await request(app).get("/api/sponsors/recently-revoked");

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0].currentName).toBe("Revoked Corp A");

      // Verify sql query order by clause contains DESC NULLS LAST
      expect(dbState.capturedOrderBy).toBeDefined();
      const sqlText = String(dbState.capturedOrderBy?.queryChunks?.map((c: any) => c?.value ?? String(c)).join(" ") ?? dbState.capturedOrderBy);
      expect(sqlText).toContain("DESC NULLS LAST");
    });
  });
});
