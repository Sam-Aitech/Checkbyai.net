import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ options: [] as any[], prune: vi.fn((cb: (e?: Error) => void) => cb()) }));
vi.mock("connect-pg-simple", () => ({
  default: () => class { constructor(o: any) { mocks.options.push(o); } query() {} pruneSessions(cb: any) { mocks.prune(cb); } },
}));

beforeEach(() => { vi.resetModules(); mocks.options = []; mocks.prune.mockClear(); });

it("uses one store with a lifetime in seconds and no background pruning timer", async () => {
  const { getSessionStore } = await import("../sessionStore");
  expect(getSessionStore()).toBe(getSessionStore());
  expect(mocks.options).toHaveLength(1);
  expect(mocks.options[0]).toMatchObject({ ttl: 7 * 24 * 60 * 60, pruneSessionInterval: false, tableName: "sessions" });
});

it("prunes on request and reports a failure to the caller", async () => {
  const { pruneExpiredSessions } = await import("../sessionStore");
  await pruneExpiredSessions();
  expect(mocks.prune).toHaveBeenCalledTimes(1);
  mocks.prune.mockImplementationOnce((cb) => cb(new Error("db down")));
  await expect(pruneExpiredSessions()).rejects.toThrow("db down");
});
