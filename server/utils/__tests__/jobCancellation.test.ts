import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  JobCancelledError,
  createJobCancellation,
  waitForSettleOrGrace,
} from "../jobCancellation";

describe("createJobCancellation", () => {
  it("lets a job run until it is cancelled", () => {
    const c = createJobCancellation();
    expect(() => c.throwIfCancelled("download")).not.toThrow();
    expect(c.cancelled).toBe(false);
  });

  it("stops the job at the next checkpoint after cancel()", () => {
    const c = createJobCancellation();
    c.cancel();
    expect(c.cancelled).toBe(true);
    expect(() => c.throwIfCancelled("state-machine")).toThrow(JobCancelledError);
    expect(() => c.throwIfCancelled("state-machine")).toThrow(/state-machine/);
  });
});

describe("waitForSettleOrGrace", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("regression: keeps the lock held while a timed-out job is still running, then gives up after the grace period", async () => {
    const neverSettles = new Promise<void>(() => {});
    let released = false;
    const wait = waitForSettleOrGrace(neverSettles, 60_000).then((outcome) => {
      released = true;
      return outcome;
    });

    await vi.advanceTimersByTimeAsync(59_999);
    expect(released).toBe(false); // lock must still be held

    await vi.advanceTimersByTimeAsync(1);
    await expect(wait).resolves.toBe("grace-expired");
    expect(released).toBe(true);
  });

  it("releases immediately once the cancelled job actually stops", async () => {
    let finish!: () => void;
    const core = new Promise<void>((resolve) => { finish = resolve; });
    const wait = waitForSettleOrGrace(core, 60_000);

    await vi.advanceTimersByTimeAsync(5_000);
    finish();
    await expect(wait).resolves.toBe("settled");
  });

  it("treats a job that throws on cancellation as settled, and never rejects", async () => {
    const core = Promise.reject(new JobCancelledError("audit-log"));
    await expect(waitForSettleOrGrace(core, 60_000)).resolves.toBe("settled");
  });

  it("does not leave its grace timer running after the job settles", async () => {
    await waitForSettleOrGrace(Promise.resolve(), 60_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
