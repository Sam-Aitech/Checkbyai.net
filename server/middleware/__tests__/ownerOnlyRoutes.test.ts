import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

/**
 * Drift guard for the owner-only surface. Route suites mock roleGuard, so nothing else would
 * notice if a destructive route silently dropped back to `admin`. This reads the route source
 * (registrations are single-line) and pins three things:
 *   1. every listed route is guarded by requireRole("owner"),
 *   2. every route that writes a fail-closed audit intent (auditBefore) is on the list,
 *   3. every requireRole("owner") registration is on the list.
 */

const ROOT = path.join(__dirname, "..", "..", "..");

interface OwnerRoute {
  method: "get" | "post" | "patch" | "delete";
  route: string;
  file: string;
  /** Destructive routes also write a fail-closed audit intent before running. */
  audited: boolean;
}

const OWNER_ONLY_ROUTES: OwnerRoute[] = [
  { method: "post", route: "/api/admin/sponsor-monitor/release-lock", file: "server/routes/admin.ts", audited: true },
  { method: "post", route: "/api/admin/sponsor-monitor/force-unlock", file: "server/routes/admin.ts", audited: true },
  { method: "delete", route: "/api/admin/trusted-patterns/:id", file: "server/routes/admin.ts", audited: true },
  { method: "delete", route: "/api/admin/global-rules/:id", file: "server/routes/admin.ts", audited: true },
  { method: "patch", route: "/api/admin/users/:id/limit", file: "server/routes/admin.ts", audited: true },
  { method: "patch", route: "/api/admin/users/:id/cos-beta", file: "server/routes/admin.ts", audited: true },
  { method: "delete", route: "/api/admin/users/:id", file: "server/routes/admin.ts", audited: true },
  { method: "post", route: "/metrics/reset", file: "server/services/monitoringService.ts", audited: true },
  { method: "get", route: "/api/admin/audit-log", file: "server/routes/admin.ts", audited: false },
];

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function registrationLine(source: string, method: string, route: string): string | undefined {
  const re = new RegExp(`app\\.${method}\\(\\s*['"\`]${escape(route)}['"\`][^\\n]*`);
  return source.match(re)?.[0];
}

/** Every `app.<method>('<route>'...` line in the files that register admin routes. */
function allRegistrations() {
  const files = [
    ...fs.readdirSync(path.join(ROOT, "server/routes")).filter((f) => f.endsWith(".ts")).map((f) => `server/routes/${f}`),
    ...fs.readdirSync(path.join(ROOT, "server/services")).filter((f) => f.endsWith(".ts")).map((f) => `server/services/${f}`),
  ];
  const out: Array<{ file: string; line: string; method: string; route: string }> = [];
  for (const file of files) {
    for (const line of read(file).split("\n")) {
      const m = line.match(/app\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/);
      if (m) out.push({ file, line, method: m[1], route: m[2] });
    }
  }
  return out;
}

describe("owner-only route surface", () => {
  it.each(OWNER_ONLY_ROUTES)("$method $route requires owner", ({ method, route, file, audited }) => {
    const line = registrationLine(read(file), method, route);
    expect(line, `route ${method.toUpperCase()} ${route} not found in ${file}`).toBeDefined();
    expect(line).toContain('requireRole("owner")');
    if (audited) expect(line).toContain("auditBefore(");
  });

  it("every fail-closed audited route is on the owner-only list", () => {
    const listed = new Set(OWNER_ONLY_ROUTES.map((r) => `${r.method} ${r.route}`));
    const audited = allRegistrations().filter((r) => r.line.includes("auditBefore("));
    expect(audited.length).toBeGreaterThan(0);
    for (const r of audited) {
      expect(listed.has(`${r.method} ${r.route}`), `${r.method.toUpperCase()} ${r.route} uses auditBefore but is not in OWNER_ONLY_ROUTES`).toBe(true);
    }
  });

  it("every requireRole(\"owner\") route is on the owner-only list", () => {
    const listed = new Set(OWNER_ONLY_ROUTES.map((r) => `${r.method} ${r.route}`));
    const owners = allRegistrations().filter((r) => r.line.includes('requireRole("owner")'));
    expect(owners.length).toBe(OWNER_ONLY_ROUTES.length);
    for (const r of owners) {
      expect(listed.has(`${r.method} ${r.route}`), `${r.method.toUpperCase()} ${r.route} requires owner but is not in OWNER_ONLY_ROUTES`).toBe(true);
    }
  });
});
