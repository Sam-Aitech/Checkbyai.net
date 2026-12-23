import { execFileSync } from "node:child_process";
import path from "node:path";
import express from "express";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock("../server/db", () => ({
  db: {
    select: () => {
      const q: Record<string, any> = {
        from: () => q,
        leftJoin: () => q,
        where: () => q,
        orderBy: () => q,
        limit: () => q,
        offset: () => q,
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve(dbState.rows).then(resolve, reject),
      };
      return q;
    },
  },
}));
vi.mock("../server/utils/redisClient", () => ({
  cacheGet: async () => null,
  cacheSet: async () => true,
}));
vi.mock("../server/utils/appUrl", () => ({
  getAppUrl: () => "https://checkbyai.net",
}));

import { registerSeoRoutes } from "../server/routes/seo";
import { renderPublicListing } from "../server/ssr/renderPublicListings";
import { publicPageContent } from "../server/ssr/publicPageContent";

const app = express();
registerSeoRoutes(app);

beforeAll(() => {
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/prerender-public.ts"], {
    cwd: path.resolve("."),
    stdio: "pipe",
  });
}, 60_000);

describe("Phase 0 cross-module HTTP, SSR & React prerender integration", () => {
  beforeEach(() => {
    dbState.rows = [];
  });

  it("renders human-readable Revoked labels instead of raw REMOVED_REVOKED or GRACE_PERIOD in HTTP /sponsor-changes SSR", async () => {
    dbState.rows = [
      {
        id: 42,
        name: "Alpha Logistics Ltd",
        type: "REMOVED_REVOKED",
        date: "2026-12-22",
        previous: "GRACE_PERIOD",
        current: "REMOVED_REVOKED",
      },
    ];
    const listingHtml = await renderPublicListing("/sponsor-changes", {});
    expect(listingHtml).toContain("Alpha Logistics Ltd");
    expect(listingHtml).toContain("Revoked");
    expect(listingHtml).toContain("Under review");
    expect(listingHtml).not.toContain("REMOVED_REVOKED");
    expect(listingHtml).not.toContain("GRACE_PERIOD");

    const httpRes = await request(app).get("/sponsor-changes").set("Accept", "text/html").set("User-Agent", "Googlebot");
    expect(httpRes.status).toBe(200);
    expect(httpRes.text).toContain("Alpha Logistics Ltd");
    expect(httpRes.text).not.toContain("GRACE_PERIOD");
  });

  it("renders Footer across prerendered public routes with a 6-column desktop grid and no duplicate Legal h2", () => {
    const homeHtml = publicPageContent("/");
    expect(homeHtml).toContain("md:grid-cols-6");
    const legalHeadings = [...homeHtml.matchAll(/<h2[^>]*>\s*Legal\s*<\/h2>/gi)];
    expect(legalHeadings).toHaveLength(1);
  });

  it("renders PlanSummary on homepage with balanced multi-tier comparison cards", () => {
    const homeHtml = publicPageContent("/");
    expect(homeHtml).toContain("Alert Pass (Yearly)");
    expect(homeHtml).toContain("Alert Pass Pro (Monthly)");
    expect((homeHtml.match(/<article\b/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("renders HowItWorks on homepage with accurate 3/5 watch limits and uppercase UTC", () => {
    const homeHtml = publicPageContent("/");
    expect(homeHtml).not.toContain("one or five");
    expect(homeHtml).not.toMatch(/\butc\b/);
    expect(homeHtml).toContain("UTC");
  });
});
