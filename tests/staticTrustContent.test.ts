import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { parse } from "node-html-parser";

const publicDir = path.resolve("client/public");
const guides = [
  "guides/how-to-check-cos-genuine",
  "guides/cos-scams-red-flags",
  "guides/employers-guide-fake-cos",
  "guides/what-to-do-fake-cos",
];
const readPage = (name: string) => {
  const root = parse(readFileSync(path.join(publicDir, `${name}.html`), "utf8"));
  return {
    all: (selector: string) => root.querySelectorAll(selector),
    attr: (selector: string, name: string) => root.querySelector(selector)?.getAttribute(name),
    text: (selector: string) => root.querySelectorAll(selector).map((el) => el.text).join(""),
  };
};

describe("Standalone guide and trust content", () => {
  it.each([...guides, "privacy", "terms"])("%s has complete, consistent social metadata", (name) => {
    const page = readPage(name);
    const meta = (key: string) => {
      const tags = page.all(`head meta[property="${key}"], head meta[name="${key}"]`);
      expect(tags).toHaveLength(1);
      return tags[0].getAttribute("content");
    };
    const canonical = `https://checkbyai.net/${name}${guides.includes(name) ? "" : ".html"}`;
    expect(page.attr('head link[rel="canonical"]', "href")).toBe(canonical);
    expect(meta("og:url")).toBe(canonical);
    expect(meta("og:title")).toBe(page.text("head title"));
    expect(meta("twitter:title")).toBe(page.text("head title"));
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
    const page = readPage(name);
    const links = page.all("a").map((link) => link.getAttribute("href") ?? "")
      .filter((href) => /^\/(?:privacy|data-security)(?:\.html)?$/.test(href));
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) {
      expect(href).toMatch(/\.html$/);
      expect(existsSync(path.join(publicDir, href))).toBe(true);
    }
    if (name === "data-security") {
      expect(page.attr('link[rel="canonical"]', "href")).toBe("https://checkbyai.net/data-security.html");
    }
  });

  it.each(guides.slice(0, 3))("%s uses a concise evergreen title", (name) => {
    const title = readPage(name).text("title");
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).not.toMatch(/\b20\d{2}\b/);
  });

  it("explains risk-analysis limits in visible copy and structured data", () => {
    const page = readPage(guides[0]);
    const body = page.text("main");
    expect(body).toContain("Suspicious or Inconclusive");
    expect(body).toContain("Only the Home Office can confirm CoS validity");
    expect(body).toContain("Technical analysis is not a genuineness verdict");
    expect(body).toContain("Human review does not provide Home Office confirmation");
    expect(body).not.toMatch(/thousands of genuine|clear result: genuine or fake|checks the document with the company/i);
    const schema = JSON.parse(page.text('script[type="application/ld+json"]'));
    expect(schema.description).toContain("Only the Home Office confirms CoS validity");
  });
});
