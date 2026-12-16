import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// react and react-dom must always share a major version. A lone react-dom major bump
// (Dependabot #159) made the whole browser app fail to mount while every CI job stayed
// green, because nothing in CI renders the app. This is the cheap tripwire for that.
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const major = (version: string) => Number.parseInt(version.replace(/^[^\d]*/, ""), 10);

const pkg = read("package.json");
const declared = (name: string): string => pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
const installed = (name: string): string => read(`node_modules/${name}/package.json`).version;

describe("React package versions", () => {
  it("declares react and react-dom on the same major", () => {
    expect(major(declared("react-dom"))).toBe(major(declared("react")));
  });

  it("installs react and react-dom on the same major", () => {
    expect(major(installed("react-dom"))).toBe(major(installed("react")));
  });

  it("keeps the type packages on the same major as the runtime", () => {
    const runtime = major(installed("react"));
    expect(major(declared("@types/react"))).toBe(runtime);
    expect(major(declared("@types/react-dom"))).toBe(runtime);
    expect(major(installed("@types/react"))).toBe(runtime);
    expect(major(installed("@types/react-dom"))).toBe(runtime);
  });
});
