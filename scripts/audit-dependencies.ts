// Audits npm and Python dependencies and fails on high or critical advisories.
//   npm run audit:all [report.md]
// Exit codes: 0 clean, 1 vulnerable, 2 an audit could not run. A broken audit never passes, and is
// never reported as a vulnerability.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { classifyNpmAudit, describeAdvisory, findPythonAdvisories, lockedPythonPackages } from "./lib/dependencyAudit";

// Has long-published advisories (such as GHSA-gm62-xv2j-4w53). If the database stops reporting it,
// a clean result would mean nothing, so the audit counts as broken. Do not use a recent release
// here: new advisories can take weeks to reach the database (urllib3 2.8.0 was still missing 15 days
// after its fix).
const KNOWN_VULNERABLE = "urllib3@2.0.6";
const BLOCKING = new Set(["high", "critical"]);

interface Section {
  exitCode: 0 | 1 | 2;
  markdown: string;
}

const broken = (name: string, reason: string): Section => ({
  exitCode: 2,
  markdown: `### ${name}: the audit could not run\n\nThis is a tooling failure, not a vulnerability finding. ${reason}`,
});

function auditNpm(): Section {
  const result = spawnSync("npm", ["run", "audit"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  console.log(output);
  const { status, advisories } = classifyNpmAudit(result.status, output);
  if (status === "passed") return { exitCode: 0, markdown: "### npm: no high or critical advisories" };
  if (status === "broken") return broken("npm", "See the audit step in the CI log for the error.");
  const list = advisories.map((id) => `- [${id}](https://github.com/advisories/${id})`).join("\n");
  return { exitCode: 1, markdown: `### npm: high or critical advisories\n\n${list}` };
}

async function auditPython(): Promise<Section> {
  const api = { apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com", token: process.env.GITHUB_TOKEN };
  try {
    if ((await findPythonAdvisories([KNOWN_VULNERABLE], api)).length === 0) {
      return broken("Python", `The advisory database did not report ${KNOWN_VULNERABLE}, which is known to be vulnerable.`);
    }
    const packages = lockedPythonPackages(readFileSync("uv.lock", "utf8"));
    const advisories = await findPythonAdvisories(packages, api);
    const blocking = advisories.filter((advisory) => BLOCKING.has(advisory.severity));
    const allowed = advisories.filter((advisory) => !BLOCKING.has(advisory.severity));
    const section = [
      `### Python: ${blocking.length > 0 ? "high or critical advisories" : "no high or critical advisories"}`,
      `Checked ${packages.length} packages from uv.lock.`,
      blocking.map(describeAdvisory).join("\n"),
      allowed.length > 0 ? `Below the threshold, not blocking:\n\n${allowed.map(describeAdvisory).join("\n")}` : "",
    ];
    return { exitCode: blocking.length > 0 ? 1 : 0, markdown: section.filter(Boolean).join("\n\n") };
  } catch (error) {
    return broken("Python", error instanceof Error ? error.message : String(error));
  }
}

const sections = [auditNpm(), await auditPython()];
const report = `## Dependency audit\n\n${sections.map((section) => section.markdown).join("\n\n")}\n`;
console.log(report);
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.exitCode = Math.max(...sections.map((section) => section.exitCode));
