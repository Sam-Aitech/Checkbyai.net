import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_H1, HOME_SEO_PARAGRAPH } from "@shared/homeCopy";
import { renderLandingPage } from "../renderLanding";

// Integration: the real client/index.html template goes through the real renderer, the way the
// server answers "/" for crawlers and no-JS clients. The hidden block must say what the visible
// page says, and must not claim things no plan delivers.
const root = path.resolve(import.meta.dirname, "..", "..", "..");
const indexHtml = fs.readFileSync(path.join(root, "client", "index.html"), "utf-8");
const rendered = renderLandingPage(undefined, indexHtml);
const landing = rendered.match(/<div class="ssr-landing"[\s\S]*?<\/nav>\s*<\/div>/)?.[0] ?? "";

describe("renderLandingPage", () => {
  it("emits the shared H1 and paragraph", () => {
    expect(landing).toContain(`<h1>${HOME_H1}</h1>`);
    expect(landing).toContain(HOME_SEO_PARAGRAPH);
  });

  it("does not advertise webhooks, unlimited search or instant delivery", () => {
    expect(landing).not.toMatch(/webhook|unlimited|instant|real-time|within minutes/i);
  });

  it("still links to the pages a crawler needs", () => {
    for (const href of ["/sponsor-monitor", "/sponsors", "/dashboard", "/pricing", "/login"]) {
      expect(landing).toContain(`href="${href}"`);
    }
  });
});

describe("static fallback in client/index.html", () => {
  const fallback = indexHtml.slice(indexHtml.indexOf("<!--SSR-->"), indexHtml.indexOf("<!--/SSR-->"));

  it("carries the same H1 as the live page", () => {
    expect(fallback).toContain(`<h1>${HOME_H1}</h1>`);
  });

  it("makes no claim the product contradicts", () => {
    expect(indexHtml).not.toMatch(/free,? unlimited|Never Miss a UK Sponsor Licence Revocation/i);
  });
});
