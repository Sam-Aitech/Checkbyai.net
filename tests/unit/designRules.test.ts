import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findDesignViolations } from "../../client/src/lib/designRules";

describe("findDesignViolations", () => {
  it("flags raw palette classes but not token classes", () => {
    expect(findDesignViolations('<p className="text-gray-500 bg-slate-900/60 border-red-200">')).toHaveLength(3);
    expect(findDesignViolations('<p className="text-muted-foreground bg-surface-inverse border-border">')).toEqual([]);
  });

  it("flags hex and rgb colours in className or style, but not SVG paint attributes", () => {
    expect(findDesignViolations('<div style={{ color: "#10b981" }} />')).toHaveLength(1);
    expect(findDesignViolations('<div className="bg-[#fff]" />')).toHaveLength(1);
    expect(findDesignViolations('<path stroke="#10B981" fill="rgb(1,2,3)" />')).toEqual([]);
  });

  it("flags a Button nested directly inside a Link (a button inside an anchor is invalid HTML)", () => {
    expect(findDesignViolations("<Link href='/x'><Button>Go</Button></Link>")).toHaveLength(1);
    expect(findDesignViolations("<Link href='/x'>\n  <Button size='sm'>Go</Button>\n</Link>")).toHaveLength(1);
    expect(findDesignViolations("<Button asChild><Link href='/x'>Go</Link></Button>")).toEqual([]);
  });

  it("flags pills on buttons but allows them on badges", () => {
    expect(findDesignViolations('<Button className="rounded-full">Go</Button>')).toHaveLength(1);
    expect(findDesignViolations('<button className="px-3 rounded-full">Go</button>')).toHaveLength(1);
    expect(findDesignViolations('<span className="st-soft rounded-full">Active</span>')).toEqual([]);
  });

  it("flags a heading level 1 that does not use a type role", () => {
    expect(findDesignViolations('<h1 className="text-5xl font-bold">Hi</h1>')).toHaveLength(1);
    expect(findDesignViolations('<h1 className="type-display max-w-2xl">Hi</h1>')).toEqual([]);
  });
});

// The files this redesign owns. A new page joins the list when it is brought onto the system.
const IN_SCOPE = [
  "client/src/components/HeroSection.tsx",
  "client/src/components/PageLayout.tsx",
  "client/src/components/Footer.tsx",
  "client/src/components/layout/Section.tsx",
  "client/src/components/pricing/PlanCardShell.tsx",
  "client/src/pages/Pricing.tsx",
  "client/src/pages/CosPricing.tsx",
  "client/src/components/InlineEmailCheckout.tsx",
  "client/src/pages/login.tsx",
  "client/src/pages/SponsorChanges.tsx",
  "client/src/components/GoogleLoginButton.tsx",
  "client/src/components/layout/ArchitecturalHeroHeader.tsx",
  "client/src/pages/Technology.tsx",
  "client/src/pages/About.tsx",
  "client/src/pages/ApiDocs.tsx",
  "client/src/pages/SponsorDirectory.tsx",
  "client/src/pages/SponsorDetail.tsx",
  ...fs.readdirSync(path.resolve("client/src/components/home")).map((f) => `client/src/components/home/${f}`),
];

describe("in-scope files follow the design rules", () => {
  it.each(IN_SCOPE)("%s", (file) => {
    const source = fs.readFileSync(path.resolve(file), "utf8");
    expect(findDesignViolations(source), file).toEqual([]);
  });
});
