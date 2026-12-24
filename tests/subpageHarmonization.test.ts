import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "node-html-parser";
import { beforeAll, describe, expect, it } from "vitest";
import { findDesignViolations } from "../client/src/lib/designRules";
import { publicPageContent } from "../server/ssr/publicPageContent";

const HARMONIZED_FILES = [
  "client/src/components/layout/ArchitecturalHeroHeader.tsx",
  "client/src/pages/Technology.tsx",
  "client/src/pages/About.tsx",
  "client/src/pages/AIGuide.tsx",
  "client/src/pages/COSGuide.tsx",
  "client/src/pages/CheckFakeCoS.tsx",
  "client/src/pages/WhatToDoFakeCoS.tsx",
  "client/src/pages/ApiDocs.tsx",
  "client/src/pages/SponsorDirectory.tsx",
  "client/src/pages/SponsorDetail.tsx",
  "client/src/pages/VerificationHistory.tsx",
  "client/src/pages/Submit.tsx",
  "client/src/pages/FreeWatchConfirm.tsx",
  "client/src/pages/not-found.tsx",
] as const;

beforeAll(() => {
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/prerender-public.ts"], {
    cwd: path.resolve("."),
    stdio: "pipe",
  });
}, 60_000);

describe("Site-wide £10k design system harmonization", () => {
  it.each(HARMONIZED_FILES)("%s obeys all design system rules with zero violations", (file) => {
    const full = path.resolve(file);
    expect(fs.existsSync(full), `missing ${file}`).toBe(true);
    const source = fs.readFileSync(full, "utf8");
    expect(findDesignViolations(source), file).toEqual([]);
  });

  it("upgrades /pricing with ArchitecturalHeroHeader and eliminates the orphaned single-card annual grid", () => {
    const html = publicPageContent("/pricing");
    const $ = (selector: string) => parse(html).querySelectorAll(selector);
    expect($("[data-arch-hero]").length).toBe(1);
    const annualGridCards = $('[data-annual-grid] [data-testid="pricing-plan-cta"]');
    expect(annualGridCards.length).toBe(2);
  });

  it("embeds the 3D CoS Forensic X-Ray interactive stage and 4K architectural header on /technology", () => {
    const html = publicPageContent("/technology");
    expect(html).toContain("data-arch-hero");
    expect(html).toContain("3D CoS Forensic X-Ray");
    expect(html).toContain("limited pilot");
  });

  it.each(["/cos-pricing", "/sponsors", "/sponsor-changes", "/about", "/api-docs"])(
    "renders %s with unified 4K ArchitecturalHeroHeader and single H1",
    (route) => {
      const html = publicPageContent(route);
      const $ = (selector: string) => parse(html).querySelectorAll(selector);
      expect($("[data-arch-hero]").length).toBe(1);
      expect($("h1").length).toBe(1);
    },
  );
});
