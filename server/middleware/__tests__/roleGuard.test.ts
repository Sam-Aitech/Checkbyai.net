import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Real roleGuard + real effectiveRole. Only storage and the logger are replaced: the route
// suites mock roleGuard entirely, so this is the only place requireRole itself is exercised.
const h = vi.hoisted(() => ({ getUser: vi.fn(), warn: vi.fn() }));

vi.mock("../../storage", () => ({ storage: { getUser: h.getUser } }));
vi.mock("../../utils/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => ({ info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: h.warn }),
  },
}));

import { hasRole, requireRole } from "../roleGuard";

const saved = { owner: process.env.OWNER_EMAILS, admin: process.env.ADMIN_EMAIL };

beforeEach(() => {
  h.getUser.mockReset();
  h.warn.mockReset();
  delete process.env.OWNER_EMAILS;
  process.env.ADMIN_EMAIL = "boss@example.com";
});

afterEach(() => {
  if (saved.owner === undefined) delete process.env.OWNER_EMAILS;
  else process.env.OWNER_EMAILS = saved.owner;
  if (saved.admin === undefined) delete process.env.ADMIN_EMAIL;
  else process.env.ADMIN_EMAIL = saved.admin;
});

async function run(minimum: Parameters<typeof requireRole>[0], opts: { authed?: boolean; dbUser?: any } = {}) {
  const { authed = true, dbUser } = opts;
  h.getUser.mockResolvedValue(dbUser);
  const req: any = { isAuthenticated: () => authed, user: { id: "u1" } };
  const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const next = vi.fn();
  await requireRole(minimum)(req, res, next);
  return { res, next };
}

describe("requireRole (real middleware)", () => {
  it("401 when not authenticated", async () => {
    const { res, next } = await run("admin", { authed: false });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("401 when the account no longer exists", async () => {
    const { res, next } = await run("admin", { dbUser: undefined });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("403 for a plain user on an admin route", async () => {
    const { res, next } = await run("admin", { dbUser: { id: "u1", role: "user", email: "x@example.com" } });
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ message: "Insufficient permissions", required: "admin" });
    expect(next).not.toHaveBeenCalled();
  });

  it("an admin who is not an owner is refused on owner routes and logged with the effective role", async () => {
    const { res, next } = await run("owner", { dbUser: { id: "u1", role: "admin", email: "second@example.com" } });
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ message: "Insufficient permissions", required: "owner" });
    expect(next).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledWith(
      expect.objectContaining({ userRole: "admin", effectiveRole: "admin", requiredRole: "owner" }),
      expect.any(String),
    );
  });

  it("the ADMIN_EMAIL admin passes owner routes, and admin routes too (hierarchy)", async () => {
    const dbUser = { id: "u1", role: "admin", email: "Boss@Example.com" };
    expect((await run("owner", { dbUser })).next).toHaveBeenCalledWith();
    expect((await run("admin", { dbUser })).next).toHaveBeenCalledWith();
  });

  it("OWNER_EMAILS overrides ADMIN_EMAIL", async () => {
    process.env.OWNER_EMAILS = "someone-else@example.com";
    const boss = { id: "u1", role: "admin", email: "boss@example.com" };
    const other = { id: "u2", role: "admin", email: "someone-else@example.com" };
    expect((await run("owner", { dbUser: boss })).res.status).toHaveBeenCalledWith(403);
    expect((await run("owner", { dbUser: other })).next).toHaveBeenCalledWith();
  });

  it("fails closed when no owner is configured", async () => {
    delete process.env.ADMIN_EMAIL;
    const { res, next } = await run("owner", { dbUser: { id: "u1", role: "admin", email: "boss@example.com" } });
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("a stored 'owner' role does not grant ownership", async () => {
    const dbUser = { id: "u1", role: "owner", email: "intruder@example.com" };
    expect((await run("owner", { dbUser })).res.status).toHaveBeenCalledWith(403);
    expect((await run("admin", { dbUser })).next).toHaveBeenCalledWith();
  });

  it("an owner email on a non-admin account grants nothing", async () => {
    const { res } = await run("admin", { dbUser: { id: "u1", role: "user", email: "boss@example.com" } });
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("passes storage errors to next()", async () => {
    const err = new Error("db down");
    h.getUser.mockRejectedValue(err);
    const req: any = { isAuthenticated: () => true, user: { id: "u1" } };
    const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    await requireRole("admin")(req, res, next);
    expect(next).toHaveBeenCalledWith(err);
  });
});

describe("hasRole", () => {
  it("orders the ladder and ranks unknown roles as viewer", () => {
    expect(hasRole("owner", "admin")).toBe(true);
    expect(hasRole("admin", "owner")).toBe(false);
    expect(hasRole("analyst", "support")).toBe(true);
    expect(hasRole("user", "support")).toBe(false);
    expect(hasRole(undefined, "viewer")).toBe(true);
  });
});
