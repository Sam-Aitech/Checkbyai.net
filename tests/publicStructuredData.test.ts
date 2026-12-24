import { beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import request from "supertest";
import { parse } from "node-html-parser";
import { registerSeoRoutes } from "../server/routes/seo";
import { publicPageContent } from "../server/ssr/publicPageContent";
import { buildCheckFakeCosSchema, buildFakeCosRecoverySchema } from "@shared/guideSchemas";
import { buildHomeSchema } from "@shared/homeSchema";
import { buildAlertPricingSchema } from "@shared/pricingSchemas";
import { serializeJsonLd } from "@shared/structuredData";
import { ALERT_PLANS_ANNUAL, ALERT_PLANS_MONTHLY } from "../client/src/lib/alertPlans";
import { ROOT_INJECTION_REGEX } from "../server/utils/sponsorSeoHtml";

// No public route in these tests should read customer records or call external services.
vi.mock("../server/db", () => ({ db: {} }));
vi.mock("../server/utils/redisClient", () => ({
  cacheGet: vi.fn(async () => null), cacheSet: vi.fn(async () => true),
}));
vi.mock("../server/utils/appUrl", () => ({ getAppUrl: () => "https://checkbyai.net" }));

const app = express();
registerSeoRoutes(app);
app.use(express.static(path.resolve("client/public")));

function schemas(html: string): Record<string, any>[] {
  return parse(html).querySelectorAll('script[type="application/ld+json"]').map(el => JSON.parse(el.rawText));
}

function nodes(html: string): Record<string, any>[] {
  return schemas(html).flatMap(schema => schema["@graph"] ?? [schema]);
}

beforeAll(() => {
  // Exercise the real anonymous React renderer, not a mocked SEO response.
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/prerender-public.ts"], {
    cwd: path.resolve("."), stdio: "pipe",
  });
}, 60_000);

describe("initial public HTML structured data", () => {
  for (const ua of ["Mozilla/5.0", "GPTBot", "Googlebot"]) {
    it.each([
      ["/pricing", ["Product", "FAQPage"], "Sponsor Licence Alerts"],
      ["/cos-pricing", ["Product", "Service"], "CoS Verification Plans"],
      ["/check-fake-cos", ["Article", "HowTo", "FAQPage"], "Formatting inconsistencies"],
      ["/what-to-do-fake-cos", ["Article", "FAQPage"], "Gather evidence"],
    ])(`serves %s with matching schemas and content for ${ua}`, async (route, types, content) => {
      const response = await request(app).get(route as string)
        .set("Accept", "text/html").set("User-Agent", ua);
      expect(response.status).toBe(200);
      const html = response.text;
      expect(html).toContain(content);
      const graph = nodes(html);
      expect(graph.map(node => node["@type"])).toEqual(expect.arrayContaining(types as string[]));
      expect(graph.some(node => ["WebApplication", "SoftwareApplication", "WebSite"].includes(node["@type"]))).toBe(false);
      expect(graph.filter(node => node["@type"] === "BreadcrumbList")).toHaveLength(1);
      // The HTTP response uses exactly what SEOHead renders for the browser.
      for (const schema of schemas(publicPageContent(route as string))) {
        expect(schemas(html)).toContainEqual(schema);
      }
    });
  }

  it("keeps complete pricing offers aligned with the cards", () => {
    const alert = schemas(publicPageContent("/pricing"));
    expect(alert).toContainEqual(buildAlertPricingSchema([...ALERT_PLANS_ANNUAL, ...ALERT_PLANS_MONTHLY]));
    const products = nodes(publicPageContent("/pricing")).filter(n => n["@type"] === "Product");
    expect(products.map(p => p.offers.price)).toEqual(["29.99", "4.99", "49.99"]);
    const cos = nodes(publicPageContent("/cos-pricing")).find(n => n["@type"] === "Product")!;
    expect(cos.offers.map((o: Record<string, string>) => o.price)).toEqual(["4.99", "24.99", "39.99", "99.99"]);
    for (const offer of cos.offers) {
      expect(offer.priceCurrency).toBe("GBP");
      expect(offer.url).toBe("https://checkbyai.net/cos-pricing");
      expect(offer.hasMerchantReturnPolicy.merchantReturnDays).toBe(14);
    }
    expect(cos.offers.find((o: Record<string, string>) => o.name === "Enterprise")).toBeUndefined();
  });

  it("uses shared article builders with the correct canonical article identities", () => {
    expect(schemas(publicPageContent("/check-fake-cos"))).toContainEqual(buildCheckFakeCosSchema());
    expect(schemas(publicPageContent("/what-to-do-fake-cos"))).toContainEqual(buildFakeCosRecoverySchema());
    const howTo = nodes(publicPageContent("/check-fake-cos")).find(n => n["@type"] === "HowTo")!;
    expect(howTo.step.map((step: Record<string, number>) => step.position)).toEqual([1, 2, 3, 4, 5]);
  });

  it("emits homepage application markup only on the homepage", async () => {
    const home = await request(app).get("/").set("Accept", "text/html");
    expect(home.status).toBe(200);
    expect(schemas(home.text)).toContainEqual(buildHomeSchema());
    expect(nodes(home.text).filter(n => n["@type"] === "WebApplication")).toHaveLength(1);
    for (const route of ["/login", "/dashboard", "/about"]) {
      const response = await request(app).get(route).set("Accept", "text/html").set("User-Agent", "GPTBot");
      expect(response.status).toBe(200);
      expect(nodes(response.text).some(n => n["@type"] === "WebApplication" || n["@type"] === "SoftwareApplication")).toBe(false);
    }
  });

  it("does not depend on a trailing JSON-LD or module script to inject the built body", () => {
    const shell = '<html><head><script type="module" src="/assets/app.js"></script></head><body><div id="root"><!--SSR--><p>fallback</p><!--/SSR--></div></body></html>';
    const body = publicPageContent("/pricing");
    const html = shell.replace(ROOT_INJECTION_REGEX, (_m, start, end) => `${start}${body}${end}`);
    expect(html).not.toContain("<p>fallback</p>");
    expect(schemas(html)).toContainEqual(buildAlertPricingSchema([...ALERT_PLANS_ANNUAL, ...ALERT_PLANS_MONTHLY]));
    expect(html).toContain('src="/assets/app.js"');
  });

  it("serializes JSON-LD safely inside an HTML script, preserving its values", () => {
    const value = { text: "</script><script>alert(1)</script> & < > $& \u2028 \u2029" };
    const json = serializeJsonLd(value);
    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(json)).toEqual(value);
    const root = parse(`<script type="application/ld+json">${json}</script>`);
    expect(root.querySelectorAll("script")).toHaveLength(1);
  });
});

describe("standalone branded favicon coverage", () => {
  it.each([
    "guides/how-to-check-cos-genuine", "guides/cos-scams-red-flags",
    "guides/employers-guide-fake-cos", "guides/what-to-do-fake-cos",
    "privacy", "terms", "data-security", "about", "cos-guide",
  ])("declares the existing custom icon in %s.html and its served HTML", async (document) => {
    const source = fs.readFileSync(`client/public/${document}.html`, "utf8");
    const route = document.startsWith("guides/") ? `/${document}` : `/${document}.html`;
    const response = await request(app).get(route).set("Accept", "text/html");
    expect(response.status).toBe(200);
    for (const html of [source, response.text]) {
      const icon = parse(html).querySelector('head link[rel="icon"][type="image/svg+xml"]');
      expect(icon?.getAttribute("href")).toBe("/favicon.svg");
    }
  });

  it("serves the same nonempty SVG asset, without creating a new icon set", async () => {
    const response = await request(app).get("/favicon.svg");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("image/svg+xml");
    expect(fs.statSync("client/public/favicon.svg").size).toBeGreaterThan(0);
  });
});
