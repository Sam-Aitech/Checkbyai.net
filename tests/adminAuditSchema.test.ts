import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { getTableColumns } from "drizzle-orm";
import { adminAuditLog } from "@shared/schema";

/**
 * Migration 0033 is hand-written SQL and there is no drizzle snapshot after 0028, so nothing else
 * would notice if schema.ts and the SQL drifted apart.
 */
describe("admin_audit_log schema matches migration 0033", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "migrations", "0033_admin_audit_log.sql"), "utf8");
  // Executable SQL only: the header comment legitimately mentions "foreign keys".
  const code = sql.replace(/--[^\n]*/g, "");
  const block = sql.match(/CREATE TABLE IF NOT EXISTS "admin_audit_log" \(([\s\S]*?)\n\);/)?.[1] ?? "";

  it("defines the same columns", () => {
    const sqlColumns = [...block.matchAll(/^\t"(\w+)"/gm)].map((m) => m[1]).sort();
    const schemaColumns = Object.values(getTableColumns(adminAuditLog)).map((c) => c.name).sort();
    expect(sqlColumns.length).toBeGreaterThan(0);
    expect(sqlColumns).toEqual(schemaColumns);
  });

  it("has no foreign keys, so history survives user deletion", () => {
    expect(code).not.toMatch(/REFERENCES|FOREIGN KEY/i);
  });

  it("is append-only: nothing in the migration deletes or truncates rows", () => {
    expect(code).not.toMatch(/\b(DELETE\s+FROM|TRUNCATE|DROP\s+TABLE)\b/i);
  });
});
