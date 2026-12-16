import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCOUNT_LINKS, LEGAL_LINKS, NAV_GROUPS, footerColumns } from "../../client/src/lib/navigation";
import { STATIC_GUIDES } from "../../shared/publicRoutes";

const root = path.resolve(".");
const appSource = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
const routes = new Set([...appSource.matchAll(/path="([^"]+)"/g)].map((m) => m[1]));

const allLinks = [...NAV_GROUPS.flatMap((g) => g.links), ...LEGAL_LINKS, ...ACCOUNT_LINKS];
const cleanHref = (href: string) => href.split(/[?#]/)[0];

describe("navigation data", () => {
  it.each(allLinks.map((l) => [l.label, l.href] as const))("%s -> %s points at a real route or public file", (_label, href) => {
    const target = cleanHref(href);
    const isRoute = routes.has(target);
    const isPublicFile = /\.\w+$/.test(target) && fs.existsSync(path.join(root, "client/public", target));
    const isCanonicalGuide = STATIC_GUIDES.some(guide => guide.path === target) &&
      fs.existsSync(path.join(root, "client/public", `${target}.html`));
    expect(isRoute || isPublicFile || isCanonicalGuide, `${href} is neither an app/server guide route nor a public file`).toBe(true);
  });

  it("has no repeated href or label inside one group", () => {
    for (const group of NAV_GROUPS) {
      expect(new Set(group.links.map((l) => l.href)).size, `${group.label} repeats an href`).toBe(group.links.length);
      expect(new Set(group.links.map((l) => l.label)).size, `${group.label} repeats a label`).toBe(group.links.length);
    }
  });

  it("lists each page once across the whole header menu", () => {
    const hrefs = NAV_GROUPS.flatMap((g) => g.links.map((l) => l.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("describes every header link so the dropdown can explain it", () => {
    for (const link of NAV_GROUPS.flatMap((g) => g.links)) expect(link.desc, link.href).toBeTruthy();
  });

  it("gives the footer the same groups as the header, without repeating a page in it", () => {
    const columns = footerColumns();
    expect(columns.map((c) => c.label)).toEqual([...NAV_GROUPS.map((g) => g.label), "Legal"]);
    const hrefs = columns.flatMap((c) => c.links.map((l) => l.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("offers signed-in free users a way to their watchlist", () => {
    expect(ACCOUNT_LINKS.some((l) => l.href === "/sponsor-monitor")).toBe(true);
  });
});

describe("header and footer are built from the shared data", () => {
  it("PageLayout and Footer import it and define no nav arrays of their own", () => {
    const layout = fs.readFileSync(path.join(root, "client/src/components/PageLayout.tsx"), "utf8");
    const footer = fs.readFileSync(path.join(root, "client/src/components/Footer.tsx"), "utf8");
    expect(layout).toContain("@/lib/navigation");
    expect(footer).toContain("@/lib/navigation");
    expect(layout).not.toMatch(/const navItems/);
    expect(footer).not.toMatch(/href:\s*"\/(sponsors|pricing|dashboard)"/);
  });
});
