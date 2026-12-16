import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { load } from "cheerio";

const publicDir = path.resolve("client/public");
const guides = [
  "guides/how-to-check-cos-genuine",
  "guides/cos-scams-red-flags",
  "guides/employers-guide-fake-cos",
  "guides/what-to-do-fake-cos",
];
const readPage = (name: string) => load(readFileSync(path.join(publicDir, `${name}.html`), "utf8"));

describe("Standalone guide and trust content", () => {
  it.each([...guides, "privacy", "terms"])("%s has complete, consistent social metadata", (name) => {
    const $ = readPage(name);
    const meta = (key: string) => {
      const tags = $(`head meta[property="${key}"], head meta[name="${key}"]`);
      expect(tags).toHaveLength(1);
      return tags.attr("content");
    };
    const canonical = `https://checkbyai.net/${name}${guides.includes(name) ? "" : ".html"}`;
    expect($('head link[rel="canonical"]').attr("href")).toBe(canonical);
    expect(meta("og:url")).toBe(canonical);
    expect(meta("og:title")).toBe($("head title").text());
    expect(meta("twitter:title")).toBe($("head title").text());
    expect(meta("og:description")).toBe(meta("description"));
    expect(meta("twitter:description")).toBe(meta("description"));
    expect(meta("og:type")).toBe(guides.includes(name) ? "article" : "website");
    expect(meta("og:site_name")).toBe("CheckByAI");
    expect(meta("twitter:card")).toBe("summary_large_image");
    const image = meta("og:image")!;
    expect(meta("twitter:image")).toBe(image);
    expect(image).toBe("https://checkbyai.net/og-image.png");
    expect(existsSync(path.join(publicDir, new URL(image).pathname))).toBe(true);
  });

  it.each(["about", "data-security", "terms"])("%s links to served trust documents", (name) => {
    const $ = readPage(name);
    const links = $("a").toArray().map((link) => $(link).attr("href") ?? "")
      .filter((href) => /^\/(?:privacy|data-security)(?:\.html)?$/.test(href));
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) {
      expect(href).toMatch(/\.html$/);
      expect(existsSync(path.join(publicDir, href))).toBe(true);
    }
    if (name === "data-security") {
      expect($('link[rel="canonical"]').attr("href")).toBe("https://checkbyai.net/data-security.html");
    }
  });

  it.each(guides.slice(0, 3))("%s uses a concise evergreen title", (name) => {
    const title = readPage(name)("title").text();
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).not.toMatch(/\b20\d{2}\b/);
  });

  it("explains risk-analysis limits in visible copy and structured data", () => {
    const $ = readPage(guides[0]);
    const body = $("main").text();
    expect(body).toContain("Suspicious or Inconclusive");
    expect(body).toContain("Only the Home Office can confirm CoS validity");
    expect(body).toContain("Technical analysis is not a genuineness verdict");
    expect(body).toContain("Human review does not provide Home Office confirmation");
    expect(body).not.toMatch(/thousands of genuine|clear result: genuine or fake|checks the document with the company/i);
    const schema = JSON.parse($('script[type="application/ld+json"]').text());
    expect(schema.description).toContain("Only the Home Office confirms CoS validity");
  });
});
