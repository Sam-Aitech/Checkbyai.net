import { describe, expect, it, vi } from "vitest";
import { createSearchIndexStore } from "../../client/src/lib/searchIndexStore";

const ROWS = [{ id: 1, n: "Acme Care Ltd", c: "Leeds", r: "Health and Care", t: "A rating", s: "ACTIVE" }];
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("search index store", () => {
  it("has no index until load resolves, then resolves with the rows", async () => {
    const store = createSearchIndexStore(async () => reply(ROWS));
    const loading = store.load();
    expect(store.current()).toBeNull();
    expect(await loading).toEqual(ROWS);
    expect(store.current()).toEqual(ROWS);
  });

  it("shares one request between concurrent and later callers", async () => {
    const fetchIndex = vi.fn(async () => reply({ success: true, data: ROWS }));
    const store = createSearchIndexStore(fetchIndex);
    expect(await Promise.all([store.load(), store.load()])).toEqual([ROWS, ROWS]);
    expect(await store.load()).toEqual(ROWS);
    expect(fetchIndex).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an error status", async () => reply({ success: false, error: "down" }, 503)],
    ["an empty register", async () => reply([])],
    ["a network failure", async () => Promise.reject(new Error("offline"))],
  ])("stays unloaded after %s, so a real sponsor is never reported as missing", async (_name, fetchIndex) => {
    const store = createSearchIndexStore(fetchIndex);
    expect(await store.load()).toBeNull();
    expect(store.current()).toBeNull();
  });

  it("tries again on the next load after a failure", async () => {
    const fetchIndex = vi.fn(async () => reply(ROWS)).mockImplementationOnce(async () => reply({}, 500));
    const store = createSearchIndexStore(fetchIndex);
    expect(await store.load()).toBeNull();
    expect(await store.load()).toEqual(ROWS);
  });
});
