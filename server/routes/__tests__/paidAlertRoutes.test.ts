import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  selects: [] as unknown[][],
  updates: [] as Record<string, unknown>[],
  prefPatches: [] as Record<string, any>[],
  paused: null as string | null,
}));

vi.mock("../../db", () => {
  const select = () => {
    const chain: any = {};
    for (const m of ["from", "innerJoin", "leftJoin", "where", "orderBy"]) chain[m] = () => chain;
    const next = async () => state.selects.shift() ?? [];
    chain.limit = next;
    chain.then = (ok: any, bad: any) => next().then(ok, bad);
    return chain;
  };
  return {
    db: {
      select,
      selectDistinct: select,
      insert: () => ({ values: async () => undefined }),
      update: () => ({
        set: (values: Record<string, unknown>) => {
          state.updates.push(values);
          return { where: () => Object.assign(Promise.resolve(), { returning: async () => [] }) };
        },
      }),
    },
  };
});
vi.mock("../../auth", () => ({
  isAuthenticated: (req: any, _res: any, next: any) => {
    req.user = { id: "u1", email: "u1@example.test", subscriptionStatus: "alert_pass" };
    next();
  },
}));
vi.mock("../../middleware/rateLimiter", async (original) => {
  const actual = await original<Record<string, unknown>>();
  const pass = (_req: any, _res: any, next: any) => next();
  return Object.fromEntries(Object.entries(actual).map(([k, v]) => [k, typeof v === "function" ? pass : v]));
});
vi.mock("../../storage", () => ({
  storage: {
    getSystemSetting: async () => state.paused,
    getUserNotifPrefs: async () => {
      const { DEFAULT_NOTIF_PREFS } = await import("@shared/schema");
      return DEFAULT_NOTIF_PREFS;
    },
    updateUserNotifPrefs: async (_id: string, patch: Record<string, any>) => { state.prefPatches.push(patch); },
  },
}));

import { encryptPhone } from "../../utils/phoneCrypto";
import { errorHandler } from "../../lib/errorHandler";
import { registerNotificationRoutes } from "../notifications";
import { registerOpsRoutes } from "../ops";
import { registerSponsorRoutes } from "../sponsors";

const SECRET = "cron-secret-for-tests";
const NUMBER = "+447700900000";

function app() {
  const server = express();
  server.use(express.json());
  registerNotificationRoutes(server);
  registerOpsRoutes(server);
  registerSponsorRoutes(server);
  server.use(errorHandler);
  return server;
}

beforeEach(() => {
  state.selects = [];
  state.updates = [];
  state.prefPatches = [];
  state.paused = null;
  vi.unstubAllEnvs();
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("ALERTS_START_DATE", "2026-12-01");
  vi.stubEnv("ALERTS_DRY_RUN", "");
  vi.stubEnv("PHONE_ENCRYPTION_KEY", "ab".repeat(32));
});

describe("POST /api/ops/cron-ping/alerts", () => {
  const call = (secret = SECRET, body: object = {}) =>
    request(app()).post("/api/ops/cron-ping/alerts").set("Authorization", `Bearer ${secret}`).send(body);

  it("rejects a wrong secret", async () => {
    expect((await call("wrong")).status).toBe(401);
  });
  it("is disabled when CRON_SECRET is not set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call()).status).toBe(503);
  });
  it("finishes the run before answering", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok", sent: { email: 0, sms: 0 } });
  });
  it("reports a dry run", async () => {
    const res = await call(SECRET, { dryRun: true });
    expect(res.body.status).toBe("dry_run");
  });
  it("fails visibly when no start date is configured", async () => {
    vi.stubEnv("ALERTS_START_DATE", "");
    const res = await call();
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("no_start_date");
  });
  it("honours the admin pause switch", async () => {
    state.paused = "true";
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("paused");
  });
});

describe("PUT /api/notification-preferences", () => {
  const saved = () => ({ smsNumber: encryptPhone(NUMBER), smsVerified: true, smsEnabled: false, whatsappNumber: null, whatsappVerified: false });

  it("drops the verified flag when the number changes", async () => {
    state.selects = [[saved()]];
    const res = await request(app()).put("/api/notification-preferences").send({ sms_number: "+447700900999" });
    expect(res.status).toBe(200);
    expect(state.updates[0]).toMatchObject({ smsVerified: false });
  });
  it("keeps the verified flag for the same number", async () => {
    state.selects = [[saved()]];
    await request(app()).put("/api/notification-preferences").send({ sms_number: NUMBER });
    expect(state.updates[0]).toMatchObject({ smsVerified: true });
  });
  it("switching texts on enables them for active events, not for opt-in ones", async () => {
    state.selects = [[saved()]];
    const res = await request(app()).put("/api/notification-preferences").send({ sms_enabled: true, sms_number: NUMBER });
    expect(res.status).toBe(200);
    expect(state.prefPatches).toHaveLength(1);
    expect(state.prefPatches[0].licence_revoked.channels.sms).toBe(true);
    expect(state.prefPatches[0].rating_upgraded).toBeUndefined();
  });
  it("saving again with texts already on leaves event choices alone", async () => {
    state.selects = [[{ ...saved(), smsEnabled: true }]];
    await request(app()).put("/api/notification-preferences").send({ sms_enabled: true, sms_number: NUMBER });
    expect(state.prefPatches).toHaveLength(0);
  });
});

describe("WhatsApp while it is not live", () => {
  it("is refused with a pointer to text alerts, instead of failing at Twilio", async () => {
    const res = await request(app()).post("/api/notification-preferences/verify-phone")
      .send({ phone_number: NUMBER, channel: "whatsapp" });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("text alerts");
  });
});

describe("PATCH /api/watches/:id/reactivate", () => {
  it("restarts the watch so changes from the inactive period are not alerted", async () => {
    state.selects = [[{ id: 5, userId: "u1", isActive: false }], []];
    const res = await request(app()).patch("/api/watches/5/reactivate");
    expect(res.status).toBe(200);
    expect(state.updates[0]).toMatchObject({ isActive: true });
    expect(state.updates[0].createdAt).toBeInstanceOf(Date);
  });
});
