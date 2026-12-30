import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTIF_PREFS } from "@shared/schema";

vi.mock("../../db", () => ({ db: {} }));

import {
  alertText,
  channelsFor,
  dueAt,
  runPaidAlerts,
  type AlertDeps,
  type AlertStore,
  type Candidate,
} from "../paidAlerts";

const NOW = new Date("2026-12-30T08:05:00Z");

function candidate(over: Partial<Candidate> = {}): Candidate {
  return {
    userId: "u1", subscriptionStatus: "alert_pass", notifPrefs: null,
    email: "u1@example.test", emailEnabled: true,
    smsEnabled: false, smsVerified: false, smsNumber: null,
    changeId: 1, organisationName: "Acme Ltd", changeType: "REMOVED_REVOKED",
    previousValue: "GRACE_PERIOD", newValue: "REMOVED_REVOKED", route: "Skilled Worker",
    detectedAt: new Date("2026-12-30T00:36:00Z"), reactivationEmailed: false, loggedChannels: [],
    ...over,
  };
}

const smsPrefs = {
  ...DEFAULT_NOTIF_PREFS,
  licence_revoked: { enabled: true, channels: { email: true, inApp: true, sms: true, webhook: false } },
};
const withSms = { smsEnabled: true, smsVerified: true, smsNumber: "enc:x", notifPrefs: smsPrefs };

type Row = { userId: string; changeId: number; channel: "email" | "sms"; batchId: string; status: string; attempts: number };

/** Mirrors the database rule that matters: one row per customer, change and channel. */
function fakeStore(candidates: Candidate[]) {
  const rows: Row[] = [];
  const store: AlertStore = {
    async findCandidates() {
      return candidates.map((c) => ({
        ...c,
        loggedChannels: rows.filter((r) => r.userId === c.userId && r.changeId === c.changeId).map((r) => r.channel),
      }));
    },
    async claimNew(b) {
      const mine = b.changeIds.filter((id) =>
        !rows.some((r) => r.userId === b.userId && r.changeId === id && r.channel === b.channel));
      for (const changeId of mine) rows.push({ userId: b.userId, changeId, channel: b.channel, batchId: b.batchId, status: "sending", attempts: 1 });
      return mine;
    },
    async findRetries() {
      return [...new Set(rows.filter((r) => r.status === "retry").map((r) => r.batchId))];
    },
    async claimRetry(batchId) {
      const mine = rows.filter((r) => r.batchId === batchId && r.status === "retry");
      if (mine.length === 0) return null;
      for (const r of mine) { r.status = "sending"; r.attempts++; }
      return { userId: mine[0].userId, channel: mine[0].channel, attempts: mine[0].attempts, changeIds: mine.map((r) => r.changeId) };
    },
    async finish(batchId, status) { for (const r of rows) if (r.batchId === batchId) r.status = status; },
    async abandonStale() { return 0; },
  };
  return { store, rows };
}

function deps(store: AlertStore, over: Partial<AlertDeps> = {}): AlertDeps {
  return {
    store,
    isPaused: vi.fn().mockResolvedValue(false),
    emailReady: vi.fn().mockResolvedValue(true),
    smsReady: () => true,
    sendEmail: vi.fn().mockResolvedValue(true),
    sendText: vi.fn().mockResolvedValue("sent"),
    alertAdmin: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

describe("dueAt", () => {
  const night = new Date("2026-12-30T00:36:00Z");
  it.each([
    ["alert_pass", "2026-12-30T08:00:00.000Z"],
    ["starter", "2026-12-30T18:00:00.000Z"],
    ["pro", "2026-12-30T07:00:00.000Z"],
    ["unlimited", "2026-12-30T07:00:00.000Z"],
    ["enterprise", "2026-12-30T07:00:00.000Z"],
  ] as const)("%s gets the nightly change at %s", (tier, expected) => {
    expect(dueAt(tier, night).toISOString()).toBe(expected);
  });
  it("pro uses 19:00 for a daytime change and rolls over after it", () => {
    expect(dueAt("pro", new Date("2026-12-30T09:00:00Z")).toISOString()).toBe("2026-12-30T19:00:00.000Z");
    expect(dueAt("pro", new Date("2026-12-30T20:00:00Z")).toISOString()).toBe("2026-12-31T07:00:00.000Z");
  });
});

describe("channelsFor", () => {
  it("emails by default and texts only an enabled, verified number", () => {
    expect(channelsFor(candidate())).toEqual(["email"]);
    expect(channelsFor(candidate(withSms))).toEqual(["email", "sms"]);
    expect(channelsFor(candidate({ ...withSms, smsVerified: false }))).toEqual(["email"]);
    expect(channelsFor(candidate({ ...withSms, smsEnabled: false }))).toEqual(["email"]);
  });
  it("respects email switched off", () => {
    expect(channelsFor(candidate({ emailEnabled: false }))).toEqual([]);
  });
  it("sends a rating upgrade only to customers who opted in", () => {
    expect(channelsFor(candidate({ changeType: "UPGRADED" }))).toEqual([]);
    const optedIn = { ...DEFAULT_NOTIF_PREFS, rating_upgraded: { enabled: true, channels: { email: true, inApp: true, sms: false, webhook: false } } };
    expect(channelsFor(candidate({ changeType: "UPGRADED", notifPrefs: optedIn }))).toEqual(["email"]);
  });
  it("never alerts free or past-due accounts, nor name changes", () => {
    expect(channelsFor(candidate({ subscriptionStatus: "free" }))).toEqual([]);
    expect(channelsFor(candidate({ subscriptionStatus: "past_due" }))).toEqual([]);
    expect(channelsFor(candidate({ changeType: "NAME_CHANGE" }))).toEqual([]);
  });
  it("stays quiet when a sponsor returns before any removal was reported", () => {
    expect(channelsFor(candidate({ changeType: "RE_ACTIVATED", previousValue: "GRACE_PERIOD" }))).toEqual([]);
  });
  it("does not email a return already covered by the reactivation email", () => {
    expect(channelsFor(candidate({ changeType: "RE_ACTIVATED", previousValue: "REMOVED_REVOKED", reactivationEmailed: true }))).toEqual([]);
  });
});

describe("alertText", () => {
  it("names the route, because a sponsor can stay listed on another one", () => {
    const text = alertText([candidate()]);
    expect(text).toContain("Acme Ltd");
    expect(text).toContain("Skilled Worker");
    expect(text).toContain("checkbyai.net");
  });
  it("summarises many changes in one text", () => {
    const text = alertText([1, 2, 3, 4].map((n) => candidate({ changeId: n, organisationName: `Company ${n}` })));
    expect(text).toContain("4 changes");
    expect(text.length).toBeLessThanOrEqual(306);
  });
});

describe("runPaidAlerts", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("ALERTS_START_DATE", "2026-12-01");
    vi.stubEnv("ALERTS_DRY_RUN", "");
  });

  it.each(["", "not-a-date"])("sends nothing without a valid start date (%j)", async (value) => {
    vi.stubEnv("ALERTS_START_DATE", value);
    const { store, rows } = fakeStore([candidate()]);
    const d = deps(store);
    expect((await runPaidAlerts({ now: NOW }, d)).status).toBe("no_start_date");
    expect(d.sendEmail).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
  });

  it("sends nothing while an admin has paused notifications", async () => {
    const { store, rows } = fakeStore([candidate()]);
    const d = deps(store, { isPaused: vi.fn().mockResolvedValue(true) });
    expect((await runPaidAlerts({ now: NOW }, d)).status).toBe("paused");
    expect(rows).toHaveLength(0);
  });

  it("sends one email per customer holding all their changes", async () => {
    const { store } = fakeStore([candidate(), candidate({ changeId: 2, organisationName: "Beta Ltd" }), candidate({ userId: "u2", email: "u2@example.test" })]);
    const d = deps(store);
    const result = await runPaidAlerts({ now: NOW }, d);
    expect(d.sendEmail).toHaveBeenCalledTimes(2);
    const first = vi.mocked(d.sendEmail).mock.calls[0];
    expect(first[0]).toBe("u1@example.test");
    expect(first[1].html).toContain("Acme Ltd");
    expect(first[1].html).toContain("Beta Ltd");
    expect(result.sent).toEqual({ email: 2, sms: 0 });
  });

  it("waits for the tier's delivery time", async () => {
    const { store } = fakeStore([candidate({ subscriptionStatus: "starter" })]);
    const d = deps(store);
    await runPaidAlerts({ now: NOW }, d);
    expect(d.sendEmail).not.toHaveBeenCalled();
    await runPaidAlerts({ now: new Date("2026-12-30T18:05:00Z") }, d);
    expect(d.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("never sends twice when the job repeats or two instances run together", async () => {
    const { store } = fakeStore([candidate(withSms)]);
    const d = deps(store);
    await Promise.all([runPaidAlerts({ now: NOW }, d), runPaidAlerts({ now: NOW }, d)]);
    await runPaidAlerts({ now: NOW }, d);
    expect(d.sendEmail).toHaveBeenCalledTimes(1);
    expect(d.sendText).toHaveBeenCalledTimes(1);
  });

  it("retries a failed email under the same idempotency key, then gives up and tells the admin", async () => {
    const { store, rows } = fakeStore([candidate()]);
    const d = deps(store, { sendEmail: vi.fn().mockResolvedValue(false) });
    for (let i = 0; i < 5; i++) await runPaidAlerts({ now: NOW }, d);
    const keys = vi.mocked(d.sendEmail).mock.calls.map((c) => c[2]);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(rows[0].status).toBe("failed");
    expect(d.alertAdmin).toHaveBeenCalled();
  });

  it("does not repeat a text whose outcome is unknown", async () => {
    const { store, rows } = fakeStore([candidate({ ...withSms, emailEnabled: false })]);
    const d = deps(store, { sendText: vi.fn().mockResolvedValue("unknown") });
    await runPaidAlerts({ now: NOW }, d);
    await runPaidAlerts({ now: NOW }, d);
    expect(d.sendText).toHaveBeenCalledTimes(1);
    expect(rows[0].status).toBe("unknown");
    expect(d.alertAdmin).toHaveBeenCalled();
  });

  it("one customer's crash does not stop the next customer's alert", async () => {
    const { store } = fakeStore([candidate(), candidate({ userId: "u2", email: "u2@example.test" })]);
    const sendEmail = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(true);
    const result = await runPaidAlerts({ now: NOW }, deps(store, { sendEmail }));
    expect(result.sent.email).toBe(1);
    expect(result.failed).toBe(1);
  });

  it("does not use up a change on a channel that is not configured", async () => {
    const { store, rows } = fakeStore([candidate(withSms)]);
    await runPaidAlerts({ now: NOW }, deps(store, { smsReady: () => false }));
    expect(rows.map((r) => r.channel)).toEqual(["email"]);
  });

  it("dry run reports counts and change IDs, writes nothing and exposes no personal data", async () => {
    const { store, rows } = fakeStore([candidate(withSms), candidate({ userId: "u2", email: "u2@example.test", changeId: 2 })]);
    const d = deps(store);
    const result = await runPaidAlerts({ now: NOW, dryRun: true }, d);
    expect(result).toMatchObject({ status: "dry_run", planned: { email: 2, sms: 1 }, changeIds: [1, 2] });
    expect(rows).toHaveLength(0);
    expect(d.sendEmail).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/example\.test|u1|u2|enc:/);
  });

  it("ALERTS_DRY_RUN forces dry run for every caller", async () => {
    vi.stubEnv("ALERTS_DRY_RUN", "true");
    const { store } = fakeStore([candidate()]);
    expect((await runPaidAlerts({ now: NOW }, deps(store))).status).toBe("dry_run");
  });
});
