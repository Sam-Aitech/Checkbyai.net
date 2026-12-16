import { describe, expect, it } from "vitest";
import {
  MAX_VERIFY_ATTEMPTS,
  nextPollStep,
  type PollStep,
  type VerifyOutcome,
} from "../../client/src/lib/checkoutVerifyPoll";

// Drives the same loop CheckoutSuccess runs, so the terminal state is observable.
function run(outcomes: VerifyOutcome[], max = MAX_VERIFY_ATTEMPTS): { step: PollStep; attempts: number } {
  for (let attempt = 0; ; attempt++) {
    const outcome = outcomes[Math.min(attempt, outcomes.length - 1)];
    const step = nextPollStep(attempt, outcome, max);
    if (step !== "retry") return { step, attempts: attempt + 1 };
  }
}

describe("nextPollStep", () => {
  it("finishes immediately when the payment is confirmed", () => {
    expect(nextPollStep(0, "paid")).toBe("done");
    expect(nextPollStep(MAX_VERIFY_ATTEMPTS - 1, "paid")).toBe("done");
  });

  it("keeps polling an unpaid session while attempts remain", () => {
    expect(nextPollStep(0, "unpaid")).toBe("retry");
    expect(nextPollStep(MAX_VERIFY_ATTEMPTS - 2, "unpaid")).toBe("retry");
  });

  it("fails on the last attempt instead of polling forever", () => {
    expect(nextPollStep(MAX_VERIFY_ATTEMPTS - 1, "unpaid")).toBe("failed");
    expect(nextPollStep(MAX_VERIFY_ATTEMPTS - 1, "error")).toBe("failed");
  });

  it("treats a transient network error like an unpaid answer until the budget is spent", () => {
    expect(nextPollStep(2, "error")).toBe("retry");
  });

  it("reaches 'done' when a lagging webhook finally lands after several unpaid checks", () => {
    const outcomes: VerifyOutcome[] = ["unpaid", "unpaid", "error", "paid"];
    expect(run(outcomes)).toEqual({ step: "done", attempts: 4 });
  });

  it("always terminates within the attempt budget", () => {
    expect(run(["unpaid"])).toEqual({ step: "failed", attempts: MAX_VERIFY_ATTEMPTS });
    expect(run(["error"], 3)).toEqual({ step: "failed", attempts: 3 });
  });

  it("gives a retry ('Try again') the full budget because attempts restart at 0", () => {
    // Regression: the page used to pass retryCount as the starting attempt, so the
    // tenth retry started at attempt 10 and got a single check with no waiting.
    expect(run(["unpaid"]).attempts).toBe(MAX_VERIFY_ATTEMPTS);
    expect(nextPollStep(0, "unpaid")).toBe("retry");
  });
});
