import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

// audit-ci 8 is ESM and imports named exports that only cross-spawn 8 provides. The global
// cross-spawn 7 override made it crash on start (Dependabot #27), and CI reported that crash
// as "high/critical vulnerabilities detected". Start the real CLI so a broken pairing is obvious.
const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

describe("dependency audit tooling", () => {
  it("starts the installed audit-ci 8 CLI", () => {
    const manifest = "node_modules/audit-ci/package.json";
    const bin = join(ROOT, dirname(manifest), "dist", "bin.js");
    const result = spawnSync(process.execPath, [bin, "--version"], { cwd: ROOT, encoding: "utf8" });

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toMatch(/^8\./);
  });

  it.each(["ci.yml", "security.yml"])("passes no flags to the audit in %s, because v8 reads them only from its config", (file) => {
    const workflow = readFileSync(join(ROOT, ".github/workflows", file), "utf8");
    const commands = workflow.match(/npm run audit\b.*/g) ?? [];
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter((command) => /npm run audit\s+--\s/.test(command))).toEqual([]);
  });

  it("keeps the full report, which CI searches for advisory ids", () => {
    expect(readFileSync(join(ROOT, "audit-ci.jsonc"), "utf8")).toMatch(/^\s*"report-type":\s*"full"/m);
  });

  it("does not install rollup, which Vite 8 replaced with rolldown", () => {
    const installed = Object.keys(read("package-lock.json").packages);
    expect(installed.filter((path) => /(^|\/)node_modules\/(rollup|@rollup\/rollup-.*)$/.test(path))).toEqual([]);
  });
});
