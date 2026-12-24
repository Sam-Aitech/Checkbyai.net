import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";

// Minimum patched releases for high advisories that failed `npm run audit` (2026-12-23).
const MINIMUMS: Record<string, string> = {
  axios: "1.21.0",
  "css-what": "8.1.0",
  domutils: "4.0.3",
  "es-toolkit": "1.53.1",
  minimatch: "11.0.10",
  parse5: "8.1.1",
  "postcss-selector-parser": "6.1.6",
};

const lock = JSON.parse(readFileSync(resolve(__dirname, "../../package-lock.json"), "utf8")) as {
  packages: Record<string, { version: string }>;
};

const atLeast = (version: string, minimum: string) =>
  version.localeCompare(minimum, undefined, { numeric: true }) >= 0;

describe("patched transitive dependencies", () => {
  for (const [name, minimum] of Object.entries(MINIMUMS)) {
    it(`every installed ${name} is at least ${minimum}`, () => {
      const installed = Object.entries(lock.packages)
        .filter(([path]) => path.endsWith(`node_modules/${name}`))
        .map(([path, pkg]) => ({ path, version: pkg.version }))
        // Older majors of minimatch are outside the advisory range.
        .filter(({ version }) => name !== "minimatch" || version.startsWith("11."));
      expect(installed.filter(({ version }) => !atLeast(version, minimum))).toEqual([]);
    });
  }

  it("declares an override floor that keeps postcss-selector-parser patched", () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf8"));
    expect(pkg.overrides["@tailwindcss/typography"]["postcss-selector-parser"]).toBe("^6.1.6");
  });

  it("no longer installs cheerio, which pins the vulnerable domutils and css-what lines", () => {
    expect(Object.keys(lock.packages).filter((path) => path.endsWith("node_modules/cheerio"))).toEqual([]);
  });

  it("carries no audit allowlist entries", () => {
    const config = readFileSync(resolve(__dirname, "../../audit-ci.jsonc"), "utf8");
    expect(config).toMatch(/"allowlist":\s*\[\s*\]/);
  });
});
