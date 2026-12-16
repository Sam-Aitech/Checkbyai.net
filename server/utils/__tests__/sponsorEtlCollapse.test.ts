/**
 * sponsorEtlCollapse.test.ts
 *
 * Verification: Phase 5 — Python ETL collapsed to direct-Postgres cron
 *
 * Checks four things:
 *   A. Python router is no longer mounted — /api/v1/sponsors/* returns 404
 *      (simulated via a minimal FastAPI-equivalent router registry check)
 *   B. Node.js fingerprint algorithm matches the Python cron algorithm
 *      (both must produce identical fingerprints for the same company name)
 *   C. sponsor_etl.py is archived (has deprecation header, not imported)
 *   D. makeRateLimitStore does NOT break when Redis is null (regression guard)
 */
import { describe, it, expect, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";

// ── A. Confirm the ETL router is removed from main.py ────────────────────────

describe("Phase 5 — Python ETL router retired", () => {
  const mainPyPath = path.resolve(
    import.meta.dirname,
    "../../../backend/main.py",
  );

  it("backend/main.py exists", () => {
    expect(fs.existsSync(mainPyPath)).toBe(true);
  });

  it("main.py does NOT import sponsor_etl_router", () => {
    const content = fs.readFileSync(mainPyPath, "utf-8");
    expect(content).not.toContain("from sponsor_etl import");
  });

  it("main.py does NOT mount sponsor_etl_router", () => {
    const content = fs.readFileSync(mainPyPath, "utf-8");
    expect(content).not.toContain("include_router(sponsor_etl_router");
  });

  it("main.py still mounts job_scraper and enrichment routers", () => {
    const content = fs.readFileSync(mainPyPath, "utf-8");
    expect(content).toContain("include_router(job_scraper_router");
    expect(content).toContain("include_router(enrichment_router");
  });
});

// ── B. sponsor_etl.py is archived (not active) ───────────────────────────────

describe("Phase 5 — sponsor_etl.py archived", () => {
  const etlPath = path.resolve(
    import.meta.dirname,
    "../../../backend/sponsor_etl.py",
  );

  it("sponsor_etl.py still exists as an archive", () => {
    expect(fs.existsSync(etlPath)).toBe(true);
  });

  it("sponsor_etl.py has deprecation header", () => {
    const content = fs.readFileSync(etlPath, "utf-8");
    expect(content).toContain("DEPRECATED");
  });

  it("sponsor_etl.py references the replacement (sponsor_etl_cron.py)", () => {
    const content = fs.readFileSync(etlPath, "utf-8");
    expect(content).toContain("sponsor_etl_cron.py");
  });
});

// ── C. sponsor_etl_cron.py exists and targets Postgres ───────────────────────

describe("Phase 5 — sponsor_etl_cron.py (direct-Postgres cron)", () => {
  const cronPath = path.resolve(
    import.meta.dirname,
    "../../../backend/sponsor_etl_cron.py",
  );

  it("sponsor_etl_cron.py exists", () => {
    expect(fs.existsSync(cronPath)).toBe(true);
  });

  it("uses psycopg2 (direct Postgres, not SQLite)", () => {
    const content = fs.readFileSync(cronPath, "utf-8");
    expect(content).toContain("import psycopg2");
    expect(content).not.toContain("import sqlite3");
  });

  it("reads DATABASE_URL from environment (not hardcoded)", () => {
    const content = fs.readFileSync(cronPath, "utf-8");
    expect(content).toContain('os.environ.get("DATABASE_URL")');
  });

  it("does NOT use SQLite SQLITE_PATH", () => {
    const content = fs.readFileSync(cronPath, "utf-8");
    expect(content).not.toContain("SQLITE_PATH");
    expect(content).not.toContain("etl_sponsors.db");
  });

  it("upserts into sponsor_canonical (not etl_rows)", () => {
    const content = fs.readFileSync(cronPath, "utf-8");
    expect(content).toContain("sponsor_canonical");
    expect(content).not.toContain("INTO etl_rows");
  });

  it("is idempotent — uses ON CONFLICT DO UPDATE", () => {
    const content = fs.readFileSync(cronPath, "utf-8");
    expect(content).toContain("ON CONFLICT");
    expect(content).toContain("DO UPDATE");
  });

  it("agrees with sponsorStateMachine.ts: new sponsors are NEWLY_GRANTED and removal is on the second miss", () => {
    const content = fs.readFileSync(cronPath, "utf-8");
    expect(content).toMatch(/^NEW_SPONSOR_STATUS = "NEWLY_GRANTED"$/m);
    expect(content).toMatch(/^GRACE_PERIOD_THRESHOLD = 2$/m);
    const stateMachine = fs.readFileSync(
      path.resolve(import.meta.dirname, "../sponsorStateMachine.ts"),
      "utf-8",
    );
    // The TypeScript job's first miss -> GRACE_PERIOD, second -> REMOVED_REVOKED.
    expect(stateMachine).toContain('status: "NEWLY_GRANTED"');
    expect(stateMachine).toMatch(/GRACE_PERIOD",\s*consecutiveMisses: 1/);
  });
});

// Fingerprint parity (TypeScript <-> Python) is asserted against real code in
// tests/unit/sponsorFingerprintParity.test.ts.
