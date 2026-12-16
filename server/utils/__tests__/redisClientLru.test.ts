import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A scripted Redis: `store` is what the server would hold. Tests flip entries in or
// out of it to simulate Redis-side expiry/invalidation.
const store = new Map<string, string>();

vi.mock("ioredis", () => ({
  default: class FakeRedis {
    async ping() { return "PONG"; }
    async get(key: string) { return store.get(key) ?? null; }
    async set(key: string, value: string) { store.set(key, value); return "OK"; }
    async del(...keys: string[]) { keys.forEach((k) => store.delete(k)); return keys.length; }
    async scan() { return ["0", [] as string[]]; }
    disconnect() {}
  },
}));
vi.mock("../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

async function freshClient() {
  vi.resetModules();
  return import("../redisClient");
}

describe("redisClient LRU accounting", () => {
  beforeEach(() => {
    store.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("regression: the byte counter counts inserts, so it can never go negative", async () => {
    const cache = await freshClient();
    await cache.cacheSet("sponsors:a", { v: 1 }, 60);
    expect(cache.getLruStats().bytes).toBe(JSON.stringify({ v: 1 }).length);
    await cache.cacheSet("sponsors:a", { v: 22 }, 60); // overwrite replaces, not adds
    expect(cache.getLruStats().bytes).toBe(JSON.stringify({ v: 22 }).length);
  });

  it("regression: flushSponsorCaches releases the bytes of the keys it removes", async () => {
    const cache = await freshClient();
    for (const key of [
      "sponsors:recently-revoked",
      "sponsors:nightly-stats",
      "sponsors:latest-change",
      "sponsors:changes",
      "sponsors:daily-digest:current:v2",
    ]) {
      await cache.cacheSet(key, { payload: "x".repeat(200) }, 60);
    }
    expect(cache.getLruStats().entries).toBe(5);
    expect(cache.getLruStats().bytes).toBeGreaterThan(0);

    await cache.flushSponsorCaches();

    expect(cache.getLruStats()).toEqual({ entries: 0, bytes: 0 });
  });

  it("does not drift after repeated set/flush cycles", async () => {
    const cache = await freshClient();
    for (let i = 0; i < 20; i++) {
      await cache.cacheSet("sponsors:changes", { n: i, pad: "y".repeat(500) }, 60);
      await cache.flushSponsorCaches();
    }
    expect(cache.getLruStats()).toEqual({ entries: 0, bytes: 0 });
  });

  it("keeps the byte count correct when a pattern flush removes keys", async () => {
    const cache = await freshClient();
    await cache.cacheSet("sponsors:a", { v: 1 }, 60);
    await cache.cacheSet("watches:b", { v: 2 }, 60);
    await cache.cacheFlushPattern("sponsors:*");
    const { entries, bytes } = cache.getLruStats();
    expect(entries).toBe(1);
    expect(bytes).toBe(JSON.stringify({ v: 2 }).length);
  });
});

describe("redisClient read-through TTL", () => {
  beforeEach(() => {
    store.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("regression: a Redis hit is not re-cached for the full five minutes", async () => {
    const cache = await freshClient();
    await cache.initRedisCache();
    store.set("sponsors:stats", JSON.stringify({ total: 7 }));

    expect(await cache.cacheGet("sponsors:stats")).toEqual({ total: 7 });

    // The key expires/is invalidated in Redis. The local copy may bridge a short
    // blip, but must not outlive it by minutes.
    store.delete("sponsors:stats");

    vi.advanceTimersByTime(20_000);
    expect(await cache.cacheGet("sponsors:stats")).toEqual({ total: 7 });

    vi.advanceTimersByTime(15_000); // 35s since the Redis hit
    expect(await cache.cacheGet("sponsors:stats")).toBeNull();
  });
});
