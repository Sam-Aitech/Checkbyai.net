import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// HeroSection starts the historical-register search from inside an async submit handler. That search
// swallows its own errors, so the call is fire-and-forget on purpose; marking it `void` says so, and
// keeps SonarCloud's "Promises must be awaited" reliability rule (a quality-gate condition) quiet.
// The component has no DOM test harness here, so this guards the source shape of those calls.

const source = readFileSync(path.resolve(import.meta.dirname, "../../client/src/components/HeroSection.tsx"), "utf8");

const callLines = source
  .split("\n")
  .map((text, index) => ({ text: text.trim(), line: index + 1 }))
  .filter(({ text }) => /\bsearchHistorical\(/.test(text) && !text.startsWith("const searchHistorical"));

describe("HeroSection historical search calls", () => {
  it("finds the call sites it is meant to guard", () => {
    expect(callLines.length).toBeGreaterThanOrEqual(3);
  });

  it("never leaves the returned promise floating", () => {
    const floating = callLines
      .filter(({ text }) => !/(^|[\s(])(void|await|return)\s+searchHistorical\(/.test(text) && !/=>\s*searchHistorical\(/.test(text))
      .map(({ text, line }) => `L${line}: ${text}`);
    expect(floating).toEqual([]);
  });

  it("keeps the debounced call returning its promise to setTimeout rather than dropping it", () => {
    const debounced = callLines.filter(({ text }) => text.includes("setTimeout"));
    expect(debounced.length).toBe(1);
    expect(debounced[0].text).toMatch(/setTimeout\(\(\) => searchHistorical\(q\), 600\)/);
  });
});
