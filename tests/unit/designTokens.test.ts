import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseTokens, resolveColor } from "../../client/src/lib/designTokens";

const css = fs.readFileSync(path.resolve("client/src/index.css"), "utf8");
const themes = { light: parseTokens(css, ":root"), dark: parseTokens(css, ".dark") } as const;

// Text on a surface must reach WCAG AA (4.5:1). Functional UI boundaries need 3:1 (WCAG 1.4.11).
// --border and --surface-inverse-border are decorative dividers by design (see index.css) and are
// deliberately not listed here.
const TEXT_PAIRS: Array<[fg: string, bg: string]> = [
  ["--foreground", "--background"],
  ["--muted-foreground", "--background"],
  ["--muted-foreground", "--card"],
  ["--muted-foreground", "--muted"],
  ["--primary", "--background"],
  ["--primary", "--card"],
  ["--primary-foreground", "--primary"],
  ["--destructive-foreground", "--destructive"],
  ["--success-foreground", "--success"],
  ["--warning-foreground", "--warning"],
  ["--info-foreground", "--info"],
  ["--surface-inverse-foreground", "--surface-inverse"],
  ["--surface-inverse-muted", "--surface-inverse"],
  ["--surface-inverse-accent", "--surface-inverse"],
  // Dark hero, nav and footer sit on the gradient tokens, so every stop must carry the same text.
  ["--surface-inverse-foreground", "--gradient-start"],
  ["--surface-inverse-foreground", "--gradient-mid"],
  ["--surface-inverse-foreground", "--gradient-end"],
  ["--surface-inverse-muted", "--gradient-start"],
  ["--surface-inverse-muted", "--gradient-mid"],
  ["--surface-inverse-muted", "--gradient-end"],
];

const BOUNDARY_PAIRS: Array<[fg: string, bg: string]> = [
  ["--input", "--background"],
  ["--border-strong", "--background"],
];

describe("parseTokens and contrastRatio", () => {
  it("resolves var() chains and hsl() to RGB", () => {
    const tokens = parseTokens(":root { --a: hsl(0, 0%, 100%); --b: var(--a); --c: #000000; }", ":root");
    expect(resolveColor(tokens, "--b")).toEqual([255, 255, 255]);
    expect(resolveColor(tokens, "--c")).toEqual([0, 0, 0]);
  });

  it("computes the WCAG ratio for black on white as 21:1", () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
  });

  it("throws on an undefined token instead of passing silently", () => {
    expect(() => resolveColor({}, "--missing")).toThrow(/--missing/);
  });
});

// The .dark block is never activated (nothing in client/src sets the class), so only the fixed
// inverse surface, which is shared by both themes, is enforced there. Enforce the rest of .dark
// when a theme switch ships.
const isInversePair = ([fg, bg]: [string, string]) => /inverse|gradient/.test(fg + bg);

describe.each(Object.entries(themes))("%s theme tokens", (name, tokens) => {
  const textPairs = name === "dark" ? TEXT_PAIRS.filter(isInversePair) : TEXT_PAIRS;
  const boundaryPairs = name === "dark" ? [] : BOUNDARY_PAIRS;

  it.each(textPairs)("%s on %s is at least 4.5:1", (fg, bg) => {
    const ratio = contrastRatio(resolveColor(tokens, fg), resolveColor(tokens, bg));
    expect(ratio, `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(boundaryPairs)("%s on %s is at least 3:1", (fg, bg) => {
    const ratio = contrastRatio(resolveColor(tokens, fg), resolveColor(tokens, bg));
    expect(ratio, `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
  });
});

describe("inverse surface stays fixed across themes", () => {
  it.each(["--surface-inverse", "--surface-inverse-foreground", "--surface-inverse-muted", "--surface-inverse-accent"])(
    "%s is identical in :root and .dark",
    (token) => {
      expect(themes.light[token]).toBeDefined();
      expect(themes.dark[token]).toBe(themes.light[token]);
    },
  );
});
