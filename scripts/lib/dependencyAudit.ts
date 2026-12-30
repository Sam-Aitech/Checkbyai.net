export interface AuditOutcome {
  status: "passed" | "vulnerable" | "broken";
  advisories: string[];
}

/** The fields used from GitHub's GET /advisories response. */
export interface Advisory {
  ghsa_id: string;
  severity: string;
  summary: string;
  html_url: string;
  withdrawn_at?: string | null;
  vulnerabilities: Array<{
    package: { ecosystem: string; name: string | null } | null;
    first_patched_version: string | null;
  }> | null;
}

const GHSA = /GHSA(?:-[a-z0-9]{4}){3}/g;

/**
 * audit-ci exits 1 both when it finds vulnerabilities and when it crashes. Only a real finding
 * prints this list, and only the ids after it broke the threshold: the full report above it also
 * names advisories that are below the threshold.
 */
export function classifyNpmAudit(exitCode: number | null, output: string): AuditOutcome {
  if (exitCode === 0) return { status: "passed", advisories: [] };
  const list = output.split("Vulnerable advisories are:")[1] ?? "";
  const advisories = [...new Set(list.match(GHSA) ?? [])];
  return { status: advisories.length > 0 ? "vulnerable" : "broken", advisories };
}

/** Registry packages in uv.lock as "name@version". The project itself is not from a registry. */
export function lockedPythonPackages(lockfile: string): string[] {
  const packages = lockfile
    .split(/^\[\[package\]\]\r?$/m)
    .slice(1)
    .filter((block) => /^source = \{ registry = /m.test(block))
    .map((block) => {
      const field = (name: string) => new RegExp(`^${name} = "([^"]+)"`, "m").exec(block)?.[1];
      return `${field("name")}@${field("version")}`;
    });
  if (packages.length === 0) throw new Error("No packages found in uv.lock");
  return packages;
}

interface AdvisoryApi {
  apiUrl: string;
  token?: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

/** Reviewed, active GitHub advisories that affect any of the given "name@version" Python packages. */
export async function findPythonAdvisories(packages: string[], api: AdvisoryApi): Promise<Advisory[]> {
  const request = api.fetch ?? fetch;
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (api.token) headers.authorization = `Bearer ${api.token}`;

  const query = new URLSearchParams({ ecosystem: "pip", per_page: "100", affects: packages.join(",") });
  const found: Advisory[] = [];
  let url: string | undefined = `${api.apiUrl}/advisories?${query}`;
  while (url) {
    const res: Response = await request(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`GitHub advisory API answered ${res.status}`);
    found.push(...((await res.json()) as Advisory[]));
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1];
  }
  return found.filter((advisory) => !advisory.withdrawn_at);
}

export function describeAdvisory(advisory: Advisory): string {
  const affected = (advisory.vulnerabilities ?? []).filter((v) => v.package?.ecosystem === "pip");
  const names = [...new Set(affected.map((v) => v.package?.name))].join(", ");
  const fixes = [...new Set(affected.map((v) => v.first_patched_version).filter(Boolean))].join(", ");
  return `- [${advisory.ghsa_id}](${advisory.html_url}) ${names} (${advisory.severity}): ${advisory.summary}. Fixed in: ${fixes || "no fix yet"}`;
}
