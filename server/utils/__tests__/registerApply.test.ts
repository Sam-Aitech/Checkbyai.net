import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  claimRows: [] as unknown[],
  savedChanges: [] as unknown[],
  events: [] as string[],
  applyStateMachine: vi.fn(),
  notifyReactivationWatchers: vi.fn(),
}));

const tx = {
  update: () => ({ set: () => ({ where: () => ({ returning: async () => mocks.claimRows }) }) }),
};

vi.mock("../../db", () => ({
  db: {
    transaction: async (fn: (t: unknown) => Promise<unknown>) => {
      try {
        const out = await fn(tx);
        mocks.events.push("commit");
        return out;
      } catch (err) {
        mocks.events.push("rollback");
        throw err;
      }
    },
    select: () => ({ from: () => ({ where: async () => mocks.savedChanges }) }),
  },
}));
vi.mock("../sponsorStateMachine", () => ({
  applyStateMachine: mocks.applyStateMachine,
  notifyReactivationWatchers: mocks.notifyReactivationWatchers,
}));

import { applyRegisterOnce } from "../registerApply";

const diff = { Additions: [], Deletions: [], Modifications: [], durationMs: 0 };
const change = { id: 7, organisationName: "Acme Ltd", changeType: "DOWNGRADED", previousValue: "A", newValue: "B" };

describe("applyRegisterOnce", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.claimRows = [{ id: 1 }];
    mocks.savedChanges = [];
    mocks.events = [];
    mocks.applyStateMachine.mockImplementation(async (_d, _t, _p, opts) => {
      await opts.onReactivated(["Back Ltd"]);
      return { changes: [change] };
    });
    mocks.notifyReactivationWatchers.mockImplementation(async () => { mocks.events.push("emails"); });
  });

  it("does not apply the same day's register twice, and reports the changes already saved", async () => {
    mocks.claimRows = [];
    mocks.savedChanges = [change];
    const result = await applyRegisterOnce(diff, "2026-12-30", "fp.csv");
    expect(mocks.applyStateMachine).not.toHaveBeenCalled();
    expect(result).toEqual({ applied: false, changes: [change] });
  });

  it("runs the state machine on the claiming transaction and emails only after commit", async () => {
    const result = await applyRegisterOnce(diff, "2026-12-30", "fp.csv");
    expect(mocks.applyStateMachine.mock.calls[0][3].conn).toBe(tx);
    expect(mocks.events).toEqual(["commit", "emails"]);
    expect(mocks.notifyReactivationWatchers).toHaveBeenCalledWith(["Back Ltd"]);
    expect(result).toEqual({ applied: true, changes: [change] });
  });

  it("rolls back and sends nothing when the state machine fails part-way", async () => {
    mocks.applyStateMachine.mockImplementation(async (_d, _t, _p, opts) => {
      await opts.onReactivated(["Back Ltd"]);
      throw new Error("db gone");
    });
    await expect(applyRegisterOnce(diff, "2026-12-30", "fp.csv")).rejects.toThrow("db gone");
    expect(mocks.events).toEqual(["rollback"]);
  });

  it("force re-applies an already applied day (start-up self-heal only)", async () => {
    mocks.claimRows = [];
    const result = await applyRegisterOnce(diff, "2026-12-30", "fp.csv", { force: true });
    expect(result.applied).toBe(true);
  });
});
