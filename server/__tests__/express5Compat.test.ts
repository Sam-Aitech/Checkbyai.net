import { describe, it, expect, afterEach } from "vitest";
import express from "express";
import { z } from "zod";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { validateQuery } from "../lib/validate";

let server: Server | undefined;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

async function get(app: express.Express, path: string) {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${path}`);
  return { status: res.status, body: await res.text() };
}

describe("Express 5 route syntax used by the app", () => {
  it("rejects the Express 4 optional-param and bare-wildcard syntax (guards against regressions)", () => {
    expect(() => express().get("/sponsor/:id/:slug?", () => undefined)).toThrow();
    expect(() => express().use("*", () => undefined)).toThrow();
  });

  it("serves /sponsor/:id with and without the optional slug", async () => {
    const app = express();
    app.get("/sponsor/:id{/:slug}", (req, res) => {
      res.json({ id: req.params.id, slug: req.params.slug ?? null });
    });
    expect(JSON.parse((await get(app, "/sponsor/12")).body)).toEqual({ id: "12", slug: null });
    await new Promise<void>((r) => server!.close(() => r()));
    expect(JSON.parse((await get(app, "/sponsor/12/acme-ltd")).body)).toEqual({ id: "12", slug: "acme-ltd" });
  });

  it("path-less app.use catches every unmatched request (SPA fallback)", async () => {
    const app = express();
    app.get("/api/x", (_req, res) => res.send("api"));
    app.use((_req, res) => res.send("index.html"));
    expect((await get(app, "/some/client/route")).body).toBe("index.html");
  });

  it("keeps nested query parsing with the extended query parser", async () => {
    const app = express();
    app.set("query parser", "extended");
    app.get("/q", (req, res) => res.json(req.query));
    expect(JSON.parse((await get(app, "/q?a[b]=1&c[]=2&c[]=3")).body)).toEqual({ a: { b: "1" }, c: ["2", "3"] });
  });
});

describe("validateQuery on Express 5 (req.query is read-only)", () => {
  it("replaces req.query with the parsed data instead of throwing", async () => {
    const app = express();
    app.get("/v", validateQuery(z.object({ n: z.coerce.number().int() })), (req, res) => {
      res.json({ n: req.query.n, type: typeof req.query.n });
    });
    expect(JSON.parse((await get(app, "/v?n=7")).body)).toEqual({ n: 7, type: "number" });
  });
});

describe("req.body default", () => {
  it("is undefined without a parser in Express 5, {} after the compat middleware", async () => {
    const bare = express();
    bare.post("/b", (req, res) => res.json({ isUndefined: req.body === undefined }));
    server = bare.listen(0);
    const { port } = server.address() as AddressInfo;
    const r1 = await fetch(`http://127.0.0.1:${port}/b`, { method: "POST" });
    expect(await r1.json()).toEqual({ isUndefined: true });
    await new Promise<void>((r) => server!.close(() => r()));

    const patched = express();
    patched.use((req, _res, next) => {
      req.body ??= {};
      next();
    });
    patched.post("/b", (req, res) => res.json(req.body));
    server = patched.listen(0);
    const p2 = (server.address() as AddressInfo).port;
    const r2 = await fetch(`http://127.0.0.1:${p2}/b`, { method: "POST" });
    expect(await r2.json()).toEqual({});
  });
});
