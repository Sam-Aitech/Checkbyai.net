import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { registerSeoRoutes } from "../seo";

// Rendering itself is verified by the public prerender build smoke test.
// These route tests isolate HTTP/metadata behaviour from build artifacts/DB.
vi.mock("../../ssr/publicPageContent", () => ({
  publicPageContent: (route: string) => ({
    "/": "<main><h1>Get notified when your sponsor's licence changes</h1></main>",
    "/sponsors": "<main><h1>UK Licensed Sponsor Register</h1><p>Search and browse the UK Home Office Register of Licensed Sponsors</p></main>",
    "/what-to-do-fake-cos": "<main><h1>What To Do If You've Bought a Fake Certificate of Sponsorship</h1><ol><li>Gather evidence</li></ol></main>",
    "/api-docs": "<main><h1>API Documentation</h1><p>limited pilot</p></main>",
  }[route] ?? `<main><h1>Public content for ${route}</h1></main>`),
}));
vi.mock("../../ssr/renderPublicListings", () => ({
  renderPublicListing: async () => "<section>Public register listings</section>",
}));

const dbState = {
  sponsorRows: [] as any[],
  changeRows: [] as any[],
};

vi.mock("../../db", () => {
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(() => Promise.resolve(dbState.sponsorRows)),
          orderBy: vi.fn(() => ({
            limit: vi.fn(() => Promise.resolve(dbState.changeRows)),
          })),
        })),
      })),
    })),
  };
  return { db };
});

const cacheState = {
  cached: null as string | null,
};

vi.mock("../../utils/redisClient", () => ({
  cacheGet: vi.fn(() => Promise.resolve(cacheState.cached)),
  cacheSet: vi.fn(() => Promise.resolve(true)),
}));

vi.mock("../../utils/appUrl", () => ({
  getAppUrl: () => "https://checkbyai.net",
}));

import { cacheGet, cacheSet } from "../../utils/redisClient";

function makeSponsor(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 42,
    fingerprint: "abc123",
    currentName: "Acme Care Ltd",
    townCity: "Leeds",
    route: "Skilled Worker",
    typeRating: "Worker (A rating)",
    status: "ACTIVE",
    grantedAt: new Date("2023-01-10"),
    removedAt: null,
    ...overrides,
  };
}

describe("GET /sponsor/:id/:slug (bot-visible SSR)", () => {
  let app: express.Express;

  beforeEach(() => {
    dbState.sponsorRows = [];
    dbState.changeRows = [];
    cacheState.cached = null;
    vi.clearAllMocks();

    app = express();
    registerSeoRoutes(app);
  });

  function botRequest(url: string) {
    return request(app).get(url).set("User-Agent", "Googlebot").set("Accept", "text/html");
  }

  it("serves the cached page verbatim on a cache hit, without querying the DB", async () => {
    cacheState.cached = "<html><body>cached sponsor page</body></html>";

    const res = await botRequest("/sponsor/42/acme-care-ltd");

    expect(res.status).toBe(200);
    expect(res.text).toBe(cacheState.cached);
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it("renders sponsor content, escapes it into title/meta/JSON-LD, and caches the result on a cache miss", async () => {
    dbState.sponsorRows = [makeSponsor()];
    dbState.changeRows = [];

    const res = await botRequest("/sponsor/42/acme-care-ltd");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.text).toContain("Acme Care Ltd");
    expect(res.text).toContain("Active UK Sponsor Licence");
    expect(res.text).toContain('<script type="application/ld+json">');
    expect(cacheSet).toHaveBeenCalledTimes(1);
    expect(cacheSet).toHaveBeenCalledWith("sponsors:seopage:42", expect.stringContaining("Acme Care Ltd"), 21600);
  });

  it("escapes a script-breakout attempt in the sponsor name out of every JSON-LD block", async () => {
    dbState.sponsorRows = [makeSponsor({ currentName: 'Acme</script><script>alert(1)</script>' })];
    dbState.changeRows = [];

    const res = await botRequest("/sponsor/42/acme-care-ltd");

    expect(res.status).toBe(200);
    expect(res.text).not.toContain("</script><script>alert(1)");
    const blocks = [...res.text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const m of blocks) expect(() => JSON.parse(m[1])).not.toThrow();
  });

  it("returns a real 404 when the sponsor does not exist, before any SPA fallback", async () => {
    dbState.sponsorRows = [];

    const res = await botRequest("/sponsor/999999/nobody-ltd");

    app.use((_req, res) => res.status(200).send("SPA shell"));
    expect(res.status).toBe(404);
    expect(res.headers["x-robots-tag"]).toBe("noindex, follow");
    expect(cacheGet).toHaveBeenCalledWith("sponsors:seopage:999999");
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it("falls through to next() for a non-numeric id instead of querying the DB", async () => {
    const res = await botRequest("/sponsor/not-a-number/acme-care-ltd");
    expect(res.status).toBe(404);
    expect(cacheGet).not.toHaveBeenCalled();
  });

  it("skips SSR entirely for non-bot requests without an html Accept header", async () => {
    const res = await request(app).get("/sponsor/42/acme-care-ltd").set("Accept", "application/json");
    expect(res.status).toBe(404);
    expect(cacheGet).not.toHaveBeenCalled();
  });
});

describe("Route-specific SSR bodies (/sponsors, /dashboard, /what-to-do-fake-cos)", () => {
  let app: express.Express;

  beforeEach(() => {
    app = express();
    registerSeoRoutes(app);
  });

  function htmlRequest(url: string) {
    return request(app).get(url).set("Accept", "text/html");
  }

  it("serves Sponsor Directory intent on /sponsors, not homepage/CoS copy", async () => {
    const res = await htmlRequest("/sponsors");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.text).toContain("UK Licensed Sponsor Register");
    expect(res.text).toContain("Search and browse the UK Home Office Register of Licensed Sponsors");
  });

  it("serves CoS verification intent on /dashboard without Sponsor Monitor copy", async () => {
    const res = await htmlRequest("/dashboard");
    expect(res.status).toBe(200);
    expect(res.text).toContain("Technical risk analysis of your Certificate of Sponsorship");
    expect(res.text).toContain("Certificate of Sponsorship Risk Check");
    expect(res.text).toContain("Not a genuineness verdict");
  });

  it("uses /dashboard as the canonical for the /verify-cos alias", async () => {
    const res = await htmlRequest("/verify-cos");
    expect(res.status).toBe(200);
    expect(res.text).toContain('<link rel="canonical" href="https://checkbyai.net/dashboard"');
  });

  it("serves API documentation intent in the initial HTML", async () => {
    const res = await htmlRequest("/api-docs");
    expect(res.status).toBe(200);
    expect(res.text).toContain("API Documentation");
    expect(res.text).toContain("limited pilot");
    expect(res.text).toContain("API Documentation (Limited Pilot)");
    if (process.env.NODE_ENV !== "production") {
      expect(res.text).toContain('src="/src/main.tsx"');
    }
  });

  it("serves the recovery guide intent on /what-to-do-fake-cos", async () => {
    const res = await htmlRequest("/what-to-do-fake-cos");
    expect(res.status).toBe(200);
    expect(res.text).toContain("What To Do If You've Bought a Fake Certificate");
  });

  it("skips SSR for non-HTML Accept headers", async () => {
    const res = await request(app).get("/sponsors").set("Accept", "application/json");
    expect(res.status).toBe(404);
  });

  it("serves static guide content for extensionless /guides/* URLs", async () => {
    for (const slug of [
      "/guides/how-to-check-cos-genuine",
      "/guides/cos-scams-red-flags",
      "/guides/employers-guide-fake-cos",
      "/guides/what-to-do-fake-cos",
    ]) {
      const res = await request(app).get(slug).set("Accept", "text/html");
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.text).not.toContain("Not Found");
    }
  });

  it("skips guide serving for non-HTML Accept headers", async () => {
    const res = await request(app).get("/guides/cos-scams-red-flags").set("Accept", "application/json");
    expect(res.status).toBe(404);
  });
});

describe("Sitemap + llms.txt safety", () => {
  let app: express.Express;

  beforeEach(() => {
    app = express();
    registerSeoRoutes(app);
  });

  it("excludes sign-in and dead routes from the core sitemap", async () => {
    const res = await request(app).get("/sitemap-core.xml");
    expect(res.status).toBe(200);
    expect(res.text).toContain("/guides/employers-guide-fake-cos");
    expect(res.text).not.toContain("/single-check");
    expect(res.text).not.toContain("/login");
    expect(res.text).not.toContain("<loc>https://checkbyai.net/privacy</loc>");
    expect(res.text).not.toContain("<loc>https://checkbyai.net/data-security</loc>");
    expect(res.text).not.toContain("<lastmod>");
    expect(res.text).toContain("/sponsors");
    expect(res.text).toContain("/dashboard");
    expect(res.text).toContain("/api-docs");
  });

  it("places API/admin/upload crawl blocks in the wildcard robots group", async () => {
    const res = await request(app).get("/robots.txt");
    expect(res.status).toBe(200);
    const wildcardGroup = res.text.split("User-agent: GPTBot")[0];
    expect(wildcardGroup).toContain("Disallow: /api/");
    expect(wildcardGroup).toContain("Disallow: /admin");
    expect(wildcardGroup).toContain("Disallow: /uploads/");
  });

  it("redirects the obsolete CoS-check URL to the current product page", async () => {
    const res = await request(app).get("/cos-check-ai").set("Accept", "text/html");
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe("/cos-pricing");
  });

  it("marks sign-in and unknown crawler routes noindex", async () => {
    const login = await request(app)
      .get("/login")
      .set("User-Agent", "Googlebot")
      .set("Accept", "text/html");
    expect(login.status).toBe(200);
    expect(login.text).toContain('<meta name="robots" content="noindex, follow"');
    expect(login.text).toContain("Sign In | CheckByAI");

    const missing = await request(app)
      .get("/this-route-does-not-exist")
      .set("User-Agent", "Googlebot")
      .set("Accept", "text/html");
    expect(missing.status).toBe(404);
    expect(missing.headers["x-robots-tag"]).toBe("noindex, follow");
  });

  it("uses neutral revocation wording and digest timing in llms.txt", async () => {
    const res = await request(app).get("/llms-full.txt");
    expect(res.status).toBe(200);
    expect(res.text).toContain("A sponsor licence change can affect sponsored workers");
    expect(res.text).toContain("GOV.UK");
    expect(res.text).not.toContain("60 days to find");
    expect(res.text).not.toContain("within minutes of detection");
    expect(res.text).not.toContain("Real-time");
  });

  it("discloses CoS risk-analysis limits in AI discovery documents", async () => {
    for (const route of ["/llms.txt", "/llms-full.txt"]) {
      const res = await request(app).get(route);
      expect(res.status).toBe(200);
      expect(res.text).toContain("Not a genuineness verdict");
      expect(res.text).toContain("only the Home Office can confirm CoS validity");
      expect(res.text).not.toMatch(/clear result: Genuine or Fake|checks the document with the company|thousands of genuine/i);
      if (route === "/llms-full.txt") {
        expect(res.text).toContain("Suspicious or Inconclusive");
        expect(res.text).toContain("human review is not Home Office confirmation");
        expect(res.text).toContain("cannot access the Home Office Sponsorship Management System");
      }
    }
  });
});

describe("Homepage brand metadata (crawler view)", () => {
  let app: express.Express;

  beforeEach(() => {
    app = express();
    registerSeoRoutes(app);
  });

  async function crawlerHome() {
    const res = await request(app).get("/").set("User-Agent", "Googlebot").set("Accept", "text/html");
    expect(res.status).toBe(200);
    return res.text;
  }

  const attr = (html: string, tag: string) => html.match(new RegExp(`${tag}="([^"]*)"`))?.[1];

  it("serves the exact title and a matching description, og and twitter set", async () => {
    const html = await crawlerHome();
    expect(html).toContain("<title>CheckByAI | UK Sponsor Licence Alerts</title>");
    const description = attr(html, '<meta name="description" content');
    expect(description!.length).toBeLessThan(155);
    expect(description!.match(/CheckByAI/g)).toHaveLength(1);
    for (const key of ["og:title", "twitter:title"]) {
      expect(attr(html, `<meta property="${key}" content`)).toBe("CheckByAI | UK Sponsor Licence Alerts");
    }
    for (const key of ["og:description", "twitter:description"]) {
      expect(attr(html, `<meta property="${key}" content`)).toBe(description);
    }
    expect(attr(html, '<meta property="og:site_name" content')).toBe("CheckByAI");
  });

  it("has one canonical on the apex root and exactly one Organization JSON-LD block", async () => {
    const html = await crawlerHome();
    expect(html.match(/<link rel="canonical"/g)).toHaveLength(1);
    expect(attr(html, '<link rel="canonical" href')).toBe("https://checkbyai.net/");
    const blocks = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) =>
      JSON.parse(m[1]),
    );
    const orgs = blocks.filter((b) => b["@type"] === "Organization");
    expect(orgs).toHaveLength(1);
    expect(orgs[0].name).toBe("CheckByAI");
    expect(orgs[0].url).toBe("https://checkbyai.net/");
  });

  it("does not put the Organization block on other routes", async () => {
    const res = await request(app).get("/pricing").set("User-Agent", "Googlebot").set("Accept", "text/html");
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('"@type":"Organization"');
  });

  it("brands every indexable crawler title as {Page name} | CheckByAI with one canonical host", async () => {
    for (const route of ["/pricing", "/sponsors", "/about", "/api-docs", "/technology", "/cos-guide", "/ai-guide"]) {
      const res = await request(app).get(route).set("User-Agent", "Googlebot").set("Accept", "text/html");
      const title = res.text.match(/<title>([^<]*)<\/title>/)![1];
      // /about deliberately leads with the brand ("About CheckByAI | ..."); appending it would double it.
      if (route !== "/about") expect(title).toMatch(/ \| CheckByAI$/);
      expect(title.match(/CheckByAI/g)).toHaveLength(1);
      expect(title).not.toMatch(/Check By AI/i);
      expect(attr(res.text, '<link rel="canonical" href')).toBe(`https://checkbyai.net${route}`);
    }
  });

  it("robots.txt lists one absolute sitemap and blocks only private areas", async () => {
    const res = await request(app).get("/robots.txt");
    expect(res.status).toBe(200);
    expect(res.text.match(/^Sitemap:/gm)).toEqual(["Sitemap:"]);
    expect(res.text).toContain("Sitemap: https://checkbyai.net/sitemap.xml");
    const wildcardGroup = res.text.split("User-agent: GPTBot")[0];
    for (const p of ["/api/", "/admin", "/uploads/", "/pro-dashboard", "/dashboard/sponsor", "/history", "/checkout/", "/receipt/"]) {
      expect(wildcardGroup).toContain(`Disallow: ${p}`);
    }
    expect(wildcardGroup).not.toMatch(/Disallow: \/dashboard\s*$/m);
    expect(wildcardGroup).not.toMatch(/Disallow: \/(assets|static|src)|\.css|\.js/);
    expect(res.text).not.toMatch(/User-agent: Googlebot/);
  });
});
