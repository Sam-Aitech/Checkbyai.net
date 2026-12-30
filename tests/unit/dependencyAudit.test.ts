import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classifyNpmAudit, findPythonAdvisories, lockedPythonPackages } from "../../scripts/lib/dependencyAudit";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const CRASH = "SyntaxError: Named export 'spawnSync' not found. The requested module 'cross-spawn' is a CommonJS module";
const BLOCKED = [
  '"advisories": { "url": "https://github.com/advisories/GHSA-aaaa-aaaa-aaaa", "severity": "moderate" }',
  "Failed security audit due to high vulnerabilities.",
  "Vulnerable advisories are:",
  "https://github.com/advisories/GHSA-bbbb-bbbb-bbbb",
  "Exiting...",
].join("\n");

const advisory = (id: string, severity: string, name = "urllib3") => ({
  ghsa_id: id,
  severity,
  summary: `${name} problem`,
  html_url: `https://github.com/advisories/${id}`,
  vulnerabilities: [{ package: { ecosystem: "pip", name }, first_patched_version: "2.8.1" }],
});
const CANARY = advisory("GHSA-gm62-xv2j-4w53", "high");

describe("classifyNpmAudit", () => {
  it("passes when audit-ci exits 0", () => {
    expect(classifyNpmAudit(0, "Passed npm security audit.")).toEqual({ status: "passed", advisories: [] });
  });

  it("reports only the advisories that broke the threshold, not every id in the full report", () => {
    expect(classifyNpmAudit(1, BLOCKED)).toEqual({ status: "vulnerable", advisories: ["GHSA-bbbb-bbbb-bbbb"] });
  });

  it("reports a crash as broken, not as a vulnerability", () => {
    expect(classifyNpmAudit(1, CRASH)).toEqual({ status: "broken", advisories: [] });
  });
});

describe("lockedPythonPackages", () => {
  it("reads every third-party package from uv.lock and leaves out the project itself", () => {
    const packages = lockedPythonPackages(read("uv.lock"));
    const total = read("uv.lock").match(/^\[\[package\]\]/gm)!.length;
    expect(packages).toHaveLength(total - 1);
    expect(packages.find((entry) => entry.startsWith("urllib3@"))).toMatch(/^urllib3@\d+\.\d+/);
    expect(packages.some((entry) => entry.startsWith("repl-nix-workspace@"))).toBe(false);
  });

  it("refuses a lockfile it cannot read, instead of auditing nothing", () => {
    expect(() => lockedPythonPackages("not a lockfile")).toThrow(/no packages/i);
  });
});

describe("findPythonAdvisories", () => {
  const json = (body: unknown, headers = {}) => new Response(JSON.stringify(body), { headers });

  it("follows pagination, so findings past the first page are not lost", async () => {
    const pages = [
      json([advisory("GHSA-aaaa-aaaa-aaaa", "low")], { link: '<https://api.test/advisories?after=x>; rel="next"' }),
      json([advisory("GHSA-bbbb-bbbb-bbbb", "critical")]),
    ];
    const urls: string[] = [];
    const found = await findPythonAdvisories(["urllib3@2.8.0"], { apiUrl: "https://api.test", fetch: async (url) => (urls.push(String(url)), pages.shift()!) });
    expect(found.map((a) => a.ghsa_id)).toEqual(["GHSA-aaaa-aaaa-aaaa", "GHSA-bbbb-bbbb-bbbb"]);
    expect(new URL(urls[0]).searchParams.get("ecosystem")).toBe("pip");
    expect(new URL(urls[0]).searchParams.get("affects")).toBe("urllib3@2.8.0");
    expect(urls[1]).toBe("https://api.test/advisories?after=x");
  });

  it("throws on an API error", async () => {
    await expect(
      findPythonAdvisories(["a@1"], { apiUrl: "https://api.test", fetch: async () => new Response("no", { status: 403 }) }),
    ).rejects.toThrow(/403/);
  });
});

// The real script in a real process: a stub npm on PATH and a local server in place of api.github.com.
describe("audit:all command", () => {
  let close = () => {};
  afterEach(() => close());

  async function run(npm: { code: number; output: string }, respond: (affects: string) => { status?: number; body: unknown }) {
    const dir = mkdtempSync(join(tmpdir(), "audit-"));
    writeFileSync(join(dir, "npm.txt"), npm.output);
    writeFileSync(join(dir, "npm"), `#!/bin/sh\ncat "${dir}/npm.txt"\nexit ${npm.code}\n`);
    chmodSync(join(dir, "npm"), 0o755);
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const { status = 200, body } = respond(new URL(req.url!, "http://x").searchParams.get("affects") ?? "");
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => server.close();
    const report = join(dir, "report.md");
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/audit-dependencies.ts", report], {
      cwd: ROOT,
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` },
    });
    child.stdout.resume();
    child.stderr.resume();
    const code = await new Promise((resolve) => child.on("close", resolve));
    return { code, report: readFileSync(report, "utf8") };
  }

  const ok = { code: 0, output: "Passed npm security audit." };
  const isCanary = (affects: string) => affects === "urllib3@2.0.6";
  const clean = (affects: string) => ({ body: isCanary(affects) ? [CANARY] : [] });

  it("exits 0 when both audits are clean", async () => {
    expect((await run(ok, clean)).code).toBe(0);
  });

  it("exits 1 and names a high Python advisory, but lets a moderate one through", async () => {
    const blocked = await run(ok, (a) => ({ body: isCanary(a) ? [CANARY] : [advisory("GHSA-cccc-cccc-cccc", "high", "lxml")] }));
    expect(blocked.code).toBe(1);
    expect(blocked.report).toContain("GHSA-cccc-cccc-cccc");
    expect(blocked.report).toContain("lxml");
    close();
    const moderate = await run(ok, (a) => ({ body: isCanary(a) ? [CANARY] : [advisory("GHSA-dddd-dddd-dddd", "medium", "lxml")] }));
    expect(moderate.code).toBe(0);
  });

  it("exits 2 and never claims a vulnerability when audit-ci crashes", async () => {
    const { code, report } = await run({ code: 1, output: CRASH }, clean);
    expect(code).toBe(2);
    expect(report).toMatch(/npm: the audit could not run/i);
    expect(report).not.toMatch(/high\/critical/i);
  });

  it("exits 2 when the advisory API fails, instead of passing", async () => {
    const { code, report } = await run(ok, () => ({ status: 403, body: { message: "rate limited" } }));
    expect(code).toBe(2);
    expect(report).toMatch(/python: the audit could not run/i);
  });

  it("exits 2 when the database no longer finds a known vulnerable package", async () => {
    const { code, report } = await run(ok, () => ({ body: [] }));
    expect(code).toBe(2);
    expect(report).toContain("urllib3@2.0.6");
  });
});

describe("workflows", () => {
  it.each(["ci.yml", "security.yml"])("%s runs both audits", (file) => {
    expect(read(`.github/workflows/${file}`)).toMatch(/npm run audit:all\b/);
  });

  it("ci.yml no longer hardcodes a vulnerability message", () => {
    expect(read(".github/workflows/ci.yml")).not.toMatch(/high\/critical vulnerabilities detected|audit-ci detected/);
  });
});
