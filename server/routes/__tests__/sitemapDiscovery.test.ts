import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PgDialect } from "drizzle-orm/pg-core";
import { PUBLIC_RENDER_ROUTES, STATIC_GUIDES, isClientRoute } from "@shared/publicRoutes";

const state = vi.hoisted(() => ({
  count: 90_001,
  rows: [] as any[],
  predicates: [] as any[],
}));
vi.mock("../../db", () => ({
  db: {
    select: (fields: any) => {
      const data = fields?.count ? [{ count: state.count }] : state.rows;
      const query: any = {
        from: () => query,
        where: (predicate: any) => { state.predicates.push(predicate); return query; },
        orderBy: () => query, limit: () => query, offset: () => query,
        then: (resolve: any, reject: any) => Promise.resolve(data).then(resolve, reject),
      };
      return query;
    },
  },
}));
vi.mock("../../utils/redisClient", () => ({
  cacheGet: async () => null, cacheSet: async () => true,
}));
vi.mock("../../utils/appUrl", () => ({ getAppUrl: () => "https://checkbyai.net" }));

import { registerSeoRoutes } from "../seo";
import { registerSponsorPageRoutes, PUBLIC_SPONSOR_STATUSES } from "../sponsorPages";

describe("Public discovery", () => {
  let app: express.Express;
  beforeEach(() => {
    state.count = 90_001;
    state.rows = [];
    state.predicates = [];
    app = express();
    registerSeoRoutes(app);
    registerSponsorPageRoutes(app);
    app.use((_req, res) => res.status(200).send("SPA fallback"));
  });

  it("advertises only URL-set sitemaps directly from the root index", async () => {
    const index = await request(app).get("/sitemap.xml");
    expect(index.status).toBe(200);
    expect(index.text).toContain("/sitemap-core.xml");
    for (const page of [0, 1, 2]) expect(index.text).toContain(`/sitemap-sponsors-${page}.xml`);
    expect(index.text).not.toContain("/sitemap-sponsors.xml");
    expect(index.text).not.toContain("/sitemap-sponsors-3.xml");
    state.count = 45_000;
    const boundary = await request(app).get("/sitemap.xml");
    expect(boundary.text).not.toContain("/sitemap-sponsors-1.xml");
    state.count = 0;
    const empty = await request(app).get("/sitemap.xml");
    expect(empty.text).not.toContain("/sitemap-sponsors-0.xml");
  });

  it("uses the same public status predicate for counts and leaves, including archives", async () => {
    state.rows = PUBLIC_SPONSOR_STATUSES.map((status, id) => ({
      id: id + 1, currentName: `${status} Employer & Co`, lastSeen: "2026-11-20",
    }));
    await request(app).get("/sitemap.xml");
    await request(app).get("/sitemap-sponsors.xml");
    const leaf = await request(app).get("/sitemap-sponsors-0.xml");
    expect(leaf.status).toBe(200);
    expect(leaf.text).toContain("<urlset");
    for (let id = 1; id <= 4; id++) expect(leaf.text).toContain(`/sponsor/${id}/`);
    const dialect = new PgDialect();
    expect(state.predicates).toHaveLength(3);
    for (const predicate of state.predicates) {
      expect(dialect.sqlToQuery(predicate).params).toEqual(PUBLIC_SPONSOR_STATUSES);
    }
  });

  it("publishes every canonical guide in the sitemap and AI discovery files", async () => {
    for (const target of ["/sitemap-core.xml", "/llms.txt", "/llms-full.txt"]) {
      const res = await request(app).get(target);
      for (const guide of STATIC_GUIDES) expect(res.text).toContain(guide.path);
    }
    for (const guide of STATIC_GUIDES) {
      const alias = await request(app).get(`${guide.path}.html`);
      expect(alias.status).toBe(301);
      expect(alias.headers.location).toBe(guide.path);
    }
  });

  it("keeps unknown URLs and missing sponsor IDs from reaching a successful fallback", async () => {
    for (const ua of ["Mozilla/5.0", "Googlebot", "GPTBot"]) {
      for (const route of ["/missing-page", "/sponsor/999/not-real", "/sponsor/12junk/name"]) {
        const res = await request(app).get(route).set("User-Agent", ua).set("Accept", "text/html");
        expect(res.status).toBe(404);
        expect(res.headers["x-robots-tag"]).toBe("noindex, follow");
        expect(res.text).not.toContain("SPA fallback");
      }
    }
  });

  it("limits SPA fallback to real routes, not arbitrary private subpaths or assets", () => {
    for (const route of [...PUBLIC_RENDER_ROUTES, "/login", "/receipt/abc", "/pro-dashboard/account", "/admin/settings"]) {
      expect(isClientRoute(route)).toBe(true);
    }
    for (const route of ["/missing.html", "/missing", "/pro-dashboard/missing", "/assets/missing.js", "/sponsor/nope"]) {
      expect(isClientRoute(route)).toBe(false);
    }
  });

  it("leaves Vite virtual modules to the development server without allowing unknown pages", async () => {
    vi.stubEnv("NODE_ENV", "development");
    try {
      for (const route of ["/@vite/client", "/@react-refresh", "/@id/virtual-module"]) {
        expect((await request(app).get(route)).status).toBe(200);
      }
      expect((await request(app).get("/unknown-page")).status).toBe(404);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows only the read-only rendering APIs within the generic API block", async () => {
    const robots = (await request(app).get("/robots.txt")).text.split("User-agent: GPTBot")[0];
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Allow: /api/sponsors/directory?");
    expect(robots).toContain("Allow: /api/sponsor-changes$");
    expect(robots).not.toContain("Allow: /api/auth");
  });
});
