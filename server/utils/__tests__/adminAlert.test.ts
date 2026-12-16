import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redis: {
    set: vi.fn(),
    del: vi.fn(),
  },
  databaseExecute: vi.fn(),
  sendEmailRequest: vi.fn(),
}));

vi.mock("../../db", () => ({ db: { execute: mocks.databaseExecute } }));
vi.mock("../redisClient", () => ({ getRedis: () => mocks.redis }));
vi.mock("../emailTransport", () => ({ sendEmailRequest: mocks.sendEmailRequest }));

describe("sendAdminAlert", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubEnv("ADMIN_EMAIL", "admin@example.test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("coalesces repeated alerts with the same incident key during the cooldown", async () => {
    mocks.databaseExecute
      .mockResolvedValueOnce({ rows: [] }) // expired-record cleanup
      .mockResolvedValueOnce({ rows: [{ incident_key: "provider-down" }] })
      .mockResolvedValueOnce({ rows: [] });
    mocks.sendEmailRequest.mockResolvedValue({ ok: true });
    const { sendAdminAlert } = await import("../adminAlert");

    await sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" });
    await sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" });

    expect(mocks.sendEmailRequest).toHaveBeenCalledTimes(1);
    expect(mocks.databaseExecute).toHaveBeenCalledTimes(3);
    expect(mocks.redis.set).not.toHaveBeenCalled();
  });

  it("releases the cooldown claim after a failed send so a retry can notify", async () => {
    mocks.databaseExecute
      .mockResolvedValueOnce({ rows: [] }) // expired-record cleanup
      .mockResolvedValueOnce({ rows: [{ incident_key: "provider-down" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ incident_key: "provider-down" }] });
    mocks.sendEmailRequest
      .mockResolvedValueOnce({ ok: false, text: async () => "temporary provider failure" })
      .mockResolvedValueOnce({ ok: true });
    const { sendAdminAlert } = await import("../adminAlert");

    await sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" });
    await sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" });

    expect(mocks.sendEmailRequest).toHaveBeenCalledTimes(2);
    expect(mocks.databaseExecute).toHaveBeenCalledTimes(4);
    expect(mocks.redis.del).not.toHaveBeenCalled();
  });

  it("allows only one concurrent send for the same incident", async () => {
    let alreadyClaimed = false;
    mocks.databaseExecute.mockImplementation(async (query: any) => {
      const statement = JSON.stringify(query.queryChunks ?? query).toLowerCase();
      if (!statement.includes("insert into admin_alert_dedup")) return { rows: [] };
      if (alreadyClaimed) return { rows: [] };
      alreadyClaimed = true;
      return { rows: [{ incident_key: "provider-down" }] };
    });
    mocks.sendEmailRequest.mockResolvedValue({ ok: true });
    const { sendAdminAlert } = await import("../adminAlert");

    await Promise.all([
      sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" }),
      sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" }),
    ]);

    expect(mocks.sendEmailRequest).toHaveBeenCalledTimes(1);
  });

  it("uses a new provider idempotency key for each cooldown occurrence", async () => {
    mocks.databaseExecute
      .mockResolvedValueOnce({ rows: [] }) // expired-record cleanup
      .mockResolvedValueOnce({ rows: [{ incident_key: "provider-down" }] })
      .mockResolvedValueOnce({ rows: [{ incident_key: "provider-down" }] });
    mocks.sendEmailRequest.mockResolvedValue({ ok: true });
    const { sendAdminAlert } = await import("../adminAlert");

    await sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" });
    await sendAdminAlert("Provider failure", "<p>Check provider</p>", undefined, { dedupeKey: "provider-down" });

    const firstKey = mocks.sendEmailRequest.mock.calls[0][1];
    const secondKey = mocks.sendEmailRequest.mock.calls[1][1];
    expect(firstKey).toMatch(/^admin-[0-9a-f-]{36}$/);
    expect(secondKey).toMatch(/^admin-[0-9a-f-]{36}$/);
    expect(secondKey).not.toBe(firstKey);
  });
});
