import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { asJob, countSessionStoreQueries, flushQueryStats, instrumentPool, trackRequestQueries } from "../queryStats";

function fakePool() {
  const client: any = { query: vi.fn(async () => ({ rows: [] })), release: vi.fn() };
  const pool: any = {
    connect: vi.fn(async () => client),
    // Like pg-pool: a pool-level query borrows a client internally.
    query: vi.fn(async function (this: any, ...args: unknown[]) {
      const c = await pool.connect();
      return c.query(...args);
    }),
  };
  instrumentPool(pool);
  return pool;
}

beforeEach(() => { flushQueryStats(); });

describe("query stats", () => {
  it("counts a pool query once, although the pool borrows a client for it", async () => {
    const pool = fakePool();
    await asJob("nightly", () => pool.query("select 1"));
    expect(flushQueryStats()).toEqual({ total: 1, bySource: { "job nightly": 1 } });
  });

  it("counts each query in a transaction, and not twice when the client is reused", async () => {
    const pool = fakePool();
    await asJob("tx", async () => {
      for (let i = 0; i < 2; i++) {
        const c = await pool.connect();
        await c.query("begin");
        await c.query("commit");
        c.release();
      }
      await pool.query("select 1");
    });
    expect(flushQueryStats().bySource).toEqual({ "job tx": 5 });
  });

  it("labels request queries by route pattern, never by ID or token", async () => {
    const pool = fakePool();
    const app = express();
    app.use(trackRequestQueries);
    app.use(async (_req, _res, next) => { await pool.query("session"); next(); });
    app.get("/sponsor/:id{/:slug}", async (_req, res) => { await pool.query("x"); res.end(); });
    await request(app).get("/sponsor/123/acme-ltd");
    const { total, bySource } = flushQueryStats();
    expect(total).toBe(2);
    expect(JSON.stringify(bySource)).not.toMatch(/123|acme/);
    expect(bySource["GET /sponsor/:id{/:slug}"]).toBe(1);
  });

  it("includes the session store's own connection", async () => {
    const store: any = { query: vi.fn() };
    const original = store.query;
    countSessionStoreQueries(store);
    store.query("SELECT sess", ["sid"]);
    expect(original).toHaveBeenCalledWith("SELECT sess", ["sid"]);
    expect(flushQueryStats().bySource).toEqual({ "session store (background)": 1 });
  });

  it("starts again from zero after each report", async () => {
    const pool = fakePool();
    await pool.query("select 1");
    expect(flushQueryStats().total).toBe(1);
    expect(flushQueryStats()).toEqual({ total: 0, bySource: {} });
  });
});
