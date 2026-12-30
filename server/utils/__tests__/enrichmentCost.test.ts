import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ selects: [] as unknown[][], inserted: [] as any[], executed: [] as any[] }));
vi.mock("../../db", () => {
  const rows = () => ({ from: () => ({ where: async () => state.selects.shift() ?? [] }) });
  return {
    db: {
      select: rows,
      selectDistinct: rows,
      insert: () => ({ values: (v: any[]) => { state.inserted.push(...v); return { onConflictDoNothing: () => ({ returning: async () => v }) }; } }),
      execute: async (q: any) => { state.executed.push(q); return { rows: [] }; },
    },
  };
});
vi.mock("../lockManager", () => ({ tryAcquireLock: async () => true, releaseLock: async () => undefined }));

beforeEach(() => { vi.resetModules(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); state.selects = []; state.inserted = []; state.executed = []; });

describe("seedEnrichmentQueue", () => {
  it("queues only watched and newly granted sponsors, not the whole register", async () => {
    state.selects = [[{ fingerprint: "watched" }], [{ fingerprint: "new" }], [{ fingerprint: "ordinary-active" }]];
    const { seedEnrichmentQueue } = await import("../enrichmentWorker");
    await seedEnrichmentQueue();
    expect([...new Set(state.inserted.map((r) => r.fingerprint))]).toEqual(["watched", "new"]);
  });
});

describe("runEnrichmentBatch claim", () => {
  async function claimSql(sidecarUp: boolean) {
    vi.stubEnv("COMPANIES_HOUSE_API_KEY", "k");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: sidecarUp, status: sidecarUp ? 200 : 503 }));
    const { runEnrichmentBatch } = await import("../enrichmentWorker");
    await runEnrichmentBatch();
    return new PgDialect().sqlToQuery(state.executed[0]);
  }
  it("leaves licence history alone while the sidecar is down, so it cannot block other work", async () => {
    const q = await claimSql(false);
    expect(q.sql).toMatch(/job_type\s*<>\s*'licence_history'/);
  });
  it("includes licence history when the sidecar is up", async () => {
    expect((await claimSql(true)).sql).not.toContain("licence_history");
  });
  it("picks up rows a crashed run left in progress", async () => {
    expect((await claimSql(true)).sql).toMatch(/in_progress'\s+AND\s+locked_at\s*</);
  });
});
