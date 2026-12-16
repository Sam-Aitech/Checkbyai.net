import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  SITE_NAME,
  buildOrganizationJsonLd,
  withBrand,
} from "@shared/seo";
import { injectOrganizationJsonLd, renderLandingPage } from "../server/ssr/renderLanding";

const root = path.resolve(import.meta.dirname, "..");
const indexHtml = fs.readFileSync(path.join(root, "client", "index.html"), "utf-8");

function meta(html: string, attr: "name" | "property", key: string): string | undefined {
  return html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`))?.[1];
}

function jsonLdBlocks(html: string): any[] {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) =>
    JSON.parse(m[1]),
  );
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx|html)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("brand constants", () => {
  it("uses the exact homepage title", () => {
    expect(HOME_TITLE).toBe("CheckByAI | UK Sponsor Licence Alerts");
  });

  it("has a one-sentence description under 155 chars with the brand once and no detection wording", () => {
    expect(HOME_DESCRIPTION.length).toBeLessThan(155);
    expect(HOME_DESCRIPTION.match(/CheckByAI/g)).toHaveLength(1);
    expect(HOME_DESCRIPTION).toContain("UK sponsor licence monitoring and alerts");
    expect(HOME_DESCRIPTION).not.toMatch(/detect|checker/i);
  });

  it("withBrand applies {Page name} | CheckByAI without doubling the brand", () => {
    expect(withBrand("Pricing")).toBe("Pricing | CheckByAI");
    expect(withBrand("Pricing | CheckByAI")).toBe("Pricing | CheckByAI");
  });

  it("builds a minimal schema.org Organization with only real URLs", () => {
    const org = buildOrganizationJsonLd();
    expect(org["@context"]).toBe("https://schema.org");
    expect(org["@type"]).toBe("Organization");
    expect(org.name).toBe(SITE_NAME);
    expect(org.url).toBe("https://checkbyai.net/");
    const logo = new URL(org.logo as string);
    expect(fs.existsSync(path.join(root, "client", "public", logo.pathname))).toBe(true);
    expect(JSON.stringify(org)).not.toMatch(/Review|AggregateRating|FAQ/);
  });
});

describe("client/index.html (static shell) stays in sync with the constants", () => {
  it("carries the exact title, description, og and twitter values", () => {
    expect(indexHtml).toContain(`<title>${HOME_TITLE}</title>`);
    expect(meta(indexHtml, "name", "title")).toBe(HOME_TITLE);
    expect(meta(indexHtml, "name", "description")).toBe(HOME_DESCRIPTION);
    expect(meta(indexHtml, "property", "og:title")).toBe(HOME_TITLE);
    expect(meta(indexHtml, "property", "og:description")).toBe(HOME_DESCRIPTION);
    expect(meta(indexHtml, "property", "twitter:title")).toBe(HOME_TITLE);
    expect(meta(indexHtml, "property", "twitter:description")).toBe(HOME_DESCRIPTION);
    expect(meta(indexHtml, "property", "og:site_name")).toBe("CheckByAI");
  });

  it("has exactly one canonical and no shell-level Organization block", () => {
    expect(indexHtml.match(/<link rel="canonical"/g)).toHaveLength(1);
    expect(jsonLdBlocks(indexHtml).filter((b) => b["@type"] === "Organization")).toHaveLength(0);
  });
});

describe("homepage render", () => {
  it("emits exactly one parseable Organization block, and injection is idempotent", () => {
    const once = renderLandingPage(undefined, indexHtml);
    const twice = injectOrganizationJsonLd(once);
    expect(twice).toBe(once);
    const orgs = jsonLdBlocks(once).filter((b) => b["@type"] === "Organization");
    expect(orgs).toHaveLength(1);
    expect(orgs[0]).toEqual(buildOrganizationJsonLd());
  });
});

describe("brand token", () => {
  // Site-facing surfaces only (page titles, headings, schema, alt text, SEO routes). Transactional
  // email templates under server/ are a separate surface and are deliberately out of scope here.
  it("never appears as Check By AI / Checkby AI in site-facing source, titles, schema or alt text", () => {
    const offenders = ["client/src", "client/index.html", "server/routes/seo.ts", "server/ssr", "shared"].flatMap((rel) => {
      const target = path.join(root, rel);
      const files = fs.statSync(target).isDirectory() ? walk(target) : [target];
      return files.filter((f) => /check\s?by\s+ai|checkby\s+ai/i.test(fs.readFileSync(f, "utf-8")));
    });
    expect(offenders.map((f) => path.relative(root, f))).toEqual([]);
  });
});
