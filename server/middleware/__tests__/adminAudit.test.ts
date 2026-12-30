import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const h = vi.hoisted(() => ({
  audit: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  hash: vi.fn((ip: string) => `hash:${ip}`),
}));

vi.mock("../../storage", () => ({ storage: { logAdminAudit: h.audit } }));
vi.mock("../../ipRateLimit", () => ({
  getClientIp: () => "1.2.3.4",
  hashIpAddress: (ip: string) => h.hash(ip),
}));
vi.mock("../../utils/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => ({ info: vi.fn(), debug: vi.fn(), warn: h.warn, error: h.error }),
  },
}));

import {
  auditAdminMutations,
  auditBefore,
  capJson,
  isAuditedRequest,
  redactForAudit,
  setAuditContext,
} from "../adminAudit";

/** Stand-in for passport + requireRole: x-user sets req.user; x-role=viewer gets 403. */
function buildApp(handlerSpy: (req: any, res: any) => void = (_req, res) => res.json({ ok: true })) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const id = req.headers["x-user"];
    if (id) req.user = { id, email: `${id}@example.test`, role: "admin" };
    next();
  });
  app.use(auditAdminMutations);
  const guard = (req: any, res: any, next: any) => {
    if (!req.user) return res.status(401).json({ message: "Unauthorized" });
    if (req.headers["x-role"] === "viewer") return res.status(403).json({ message: "Insufficient permissions" });
    next();
  };
  app.post("/api/admin/users/:id/limit", guard, handlerSpy);
  app.get("/api/admin/users", guard, (_req, res) => res.json([]));
  app.post("/api/ops/client-error", (_req, res) => res.json({ ok: true }));
  app.post("/api/ops/jobs/:jobName/trigger", guard, handlerSpy);
  app.post("/api/admin/billing/configure-webhook", guard, handlerSpy);
  app.delete("/api/admin/users/:id", guard, auditBefore("user.delete", { targetType: "user" }), handlerSpy);
  return app;
}

const flush = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  h.audit.mockReset();
  h.audit.mockResolvedValue(undefined);
  h.warn.mockReset();
  h.error.mockReset();
  h.hash.mockReset();
  h.hash.mockImplementation((ip: string) => `hash:${ip}`);
});

describe("isAuditedRequest", () => {
  it.each([
    ["POST", "/api/admin/users/1/limit", true],
    ["DELETE", "/api/admin/users/1", true],
    ["PATCH", "/api/logs/5/feedback", true],
    ["POST", "/api/ops/jobs/x/trigger", true],
    ["POST", "/metrics/reset", true],
    ["POST", "/API/ADMIN/users/1/limit", true], // express routing is case-insensitive
    ["POST", "/api/admin/users/1/limit/", true],
    ["GET", "/api/admin/users", false],
    ["HEAD", "/api/admin/users", false],
    ["POST", "/api/ops/client-error", false],
    ["POST", "/api/ops/cron-ping", false],
    ["POST", "/api/ops/cron-ping/alerts", false],
    ["POST", "/api/auth/login", false],
    ["POST", "/api/paid/submit", false],
  ])("%s %s -> %s", (method, path, expected) => {
    expect(isAuditedRequest(method, path)).toBe(expected);
  });
});

describe("redaction", () => {
  it("redacts sensitive keys at any depth and truncates long strings", () => {
    const out = redactForAudit({
      limit: 5,
      password: "hunter2",
      nested: { apiKey: "k", fine: "ok", deeper: { verificationCode: "123456" } },
      list: [{ token: "t", name: "n" }],
      long: "x".repeat(2000),
    })!;
    expect(out.limit).toBe(5);
    expect(out.password).toBe("[redacted]");
    expect((out.nested as any).apiKey).toBe("[redacted]");
    expect((out.nested as any).fine).toBe("ok");
    expect((out.nested as any).deeper.verificationCode).toBe("[redacted]");
    expect((out.list as any)[0].token).toBe("[redacted]");
    expect((out.list as any)[0].name).toBe("n");
    expect((out.long as string).length).toBeLessThan(600);
  });

  it("ignores non-object bodies", () => {
    expect(redactForAudit(undefined)).toBeUndefined();
    expect(redactForAudit("text")).toBeUndefined();
    expect(redactForAudit([1, 2])).toBeUndefined();
  });

  it("keeps only key names when a value is oversize", () => {
    const big: Record<string, unknown> = {};
    for (let i = 0; i < 200; i++) big[`field${i}`] = "y".repeat(100);
    const capped = capJson(big, 1024)!;
    expect(capped._truncated).toBe(true);
    expect(Array.isArray(capped.keys)).toBe(true);
    expect(capJson({ a: 1 }, 1024)).toEqual({ a: 1 });
  });
});

describe("auditAdminMutations (passive)", () => {
  it("records a successful mutation with actor, route pattern, target and redacted body", async () => {
    const res = await request(buildApp())
      .post("/api/admin/users/u-42/limit?debug=1")
      .set("x-user", "admin-1")
      .set("user-agent", "vitest-agent")
      .send({ limit: 5, password: "secret-pw" });
    expect(res.status).toBe(200);

    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(1));
    const rec = h.audit.mock.calls[0][0];
    // action uses the route pattern, which proves req.route is still populated at 'finish'
    expect(rec.action).toBe("POST /api/admin/users/:id/limit");
    expect(rec.actorId).toBe("admin-1");
    expect(rec.actorEmail).toBe("admin-1@example.test");
    expect(rec.outcome).toBe("success");
    expect(rec.statusCode).toBe(200);
    expect(rec.targetType).toBe("users");
    expect(rec.targetId).toBe("u-42");
    expect(rec.path).toBe("/api/admin/users/u-42/limit"); // no query string
    expect(rec.ipHash).toBe("hash:1.2.3.4");
    expect(rec.userAgent).toBe("vitest-agent");
    expect(rec.requestBody).toEqual({ limit: 5, password: "[redacted]" });
    expect(typeof rec.requestId).toBe("string");
  });

  it("records a 403 from the role guard as denied", async () => {
    await request(buildApp()).post("/api/admin/users/u1/limit").set("x-user", "v").set("x-role", "viewer").send({});
    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(1));
    expect(h.audit.mock.calls[0][0]).toMatchObject({ outcome: "denied", statusCode: 403, actorId: "v" });
  });

  it("does not store anonymous 401s (log only)", async () => {
    const res = await request(buildApp()).post("/api/admin/users/u1/limit").send({});
    expect(res.status).toBe(401);
    await flush();
    expect(h.audit).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalled();
  });

  it("does not audit reads or the unauthenticated ops endpoints", async () => {
    const app = buildApp();
    await request(app).get("/api/admin/users").set("x-user", "a");
    await request(app).post("/api/ops/client-error").send({ message: "boom" });
    await flush();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("is not bypassed by upper-case paths", async () => {
    const res = await request(buildApp()).post("/API/ADMIN/users/u1/limit").set("x-user", "a").send({ limit: 1 });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(1));
  });

  it("records the effective role, so an owner shows as owner", async () => {
    const savedOwner = process.env.OWNER_EMAILS;
    process.env.OWNER_EMAILS = "admin-1@example.test";
    try {
      await request(buildApp()).post("/api/admin/users/u1/limit").set("x-user", "admin-1").send({ limit: 1 });
      await request(buildApp()).post("/api/admin/users/u1/limit").set("x-user", "admin-2").send({ limit: 1 });
      await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(2));
      const roles = Object.fromEntries(h.audit.mock.calls.map((c) => [c[0].actorId, c[0].actorRole]));
      expect(roles).toEqual({ "admin-1": "owner", "admin-2": "admin" });
    } finally {
      if (savedOwner === undefined) delete process.env.OWNER_EMAILS;
      else process.env.OWNER_EMAILS = savedOwner;
    }
  });

  it("marks a handler error as failed", async () => {
    const app = buildApp((_req, res) => res.status(500).json({ message: "boom" }));
    await request(app).post("/api/ops/jobs/syncJob/trigger").set("x-user", "a").send({});
    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(1));
    expect(h.audit.mock.calls[0][0]).toMatchObject({ outcome: "failed", statusCode: 500, targetId: "syncJob" });
  });

  it("is fail-open: a storage failure is logged and the response is unaffected", async () => {
    h.audit.mockRejectedValue(new Error("db down"));
    const res = await request(buildApp()).post("/api/admin/users/u1/limit").set("x-user", "a").send({ limit: 2 });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(h.error).toHaveBeenCalled());
  });

  it("never stores the body of secret-bearing endpoints", async () => {
    await request(buildApp()).post("/api/admin/billing/configure-webhook").set("x-user", "a").send({ url: "https://x.test" });
    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(1));
    expect(h.audit.mock.calls[0][0].requestBody).toBeNull();
  });

  it("stores a null ip hash instead of failing when the salt is missing", async () => {
    h.hash.mockImplementation(() => {
      throw new Error("IP_HASH_SALT environment variable is required");
    });
    const res = await request(buildApp()).post("/api/admin/users/u1/limit").set("x-user", "a").send({});
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(1));
    expect(h.audit.mock.calls[0][0].ipHash).toBeNull();
  });
});

describe("auditBefore (fail-closed)", () => {
  it("writes an intent row before the handler, then completes the same row", async () => {
    let callsWhenHandlerRan = -1;
    const app = buildApp((req, res) => {
      callsWhenHandlerRan = h.audit.mock.calls.length;
      setAuditContext(res, { before: { email: "gone@example.test", role: "user" }, targetId: "u-9" });
      res.json({ ok: true });
    });
    const res = await request(app).delete("/api/admin/users/u-9").set("x-user", "admin-1");
    expect(res.status).toBe(200);
    expect(callsWhenHandlerRan).toBe(1);

    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(2));
    const [intent, done] = h.audit.mock.calls.map((c) => c[0]);
    expect(intent).toMatchObject({ outcome: "intent", action: "user.delete", statusCode: null, actorId: "admin-1" });
    expect(done).toMatchObject({ outcome: "success", statusCode: 200, action: "user.delete", targetId: "u-9" });
    expect(done.requestId).toBe(intent.requestId); // one row per request
    expect(done.beforeState).toEqual({ email: "gone@example.test", role: "user" });
  });

  it("refuses with 503 and never runs the handler when the intent cannot be written", async () => {
    h.audit.mockRejectedValue(new Error("table missing"));
    const handler = vi.fn((_req: any, res: any) => res.json({ ok: true }));
    const res = await request(buildApp(handler)).delete("/api/admin/users/u-9").set("x-user", "admin-1");
    expect(res.status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
    expect(h.error).toHaveBeenCalled();
  });

  it("does not write an intent for callers the role guard rejects", async () => {
    await request(buildApp()).delete("/api/admin/users/u-9").set("x-user", "v").set("x-role", "viewer");
    await vi.waitFor(() => expect(h.audit).toHaveBeenCalledTimes(1));
    expect(h.audit.mock.calls[0][0]).toMatchObject({ outcome: "denied", statusCode: 403 });
  });
});
