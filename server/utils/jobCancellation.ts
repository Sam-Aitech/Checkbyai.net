// Cooperative cancellation for long-running jobs that are guarded by a watchdog.
//
// A watchdog that only rejects a Promise.race does not stop the work: the losing
// promise keeps running and keeps writing. If the job's lock is released at that
// point, the next trigger starts a second run next to the orphan. The pieces below
// let the watchdog (1) ask the job to stop at its next checkpoint and (2) keep the
// lock held until the job has actually stopped, or a bounded grace period passes.

export class JobCancelledError extends Error {
  constructor(public readonly phase: string) {
    super(`Job cancelled before "${phase}"`);
    this.name = "JobCancelledError";
  }
}

export interface JobCancellation {
  /** Called by the watchdog when the time budget is spent. */
  cancel(): void;
  readonly cancelled: boolean;
  /** Call at phase boundaries. Throws JobCancelledError once cancel() has been called. */
  throwIfCancelled(phase: string): void;
}

export function createJobCancellation(): JobCancellation {
  let cancelled = false;
  return {
    cancel() {
      cancelled = true;
    },
    get cancelled() {
      return cancelled;
    },
    throwIfCancelled(phase: string) {
      if (cancelled) throw new JobCancelledError(phase);
    },
  };
}

/**
 * Resolves as soon as `settled` finishes (resolve or reject), or after `graceMs`,
 * whichever comes first. Never rejects, and never leaves its timer running.
 */
export async function waitForSettleOrGrace(
  settled: Promise<unknown>,
  graceMs: number,
): Promise<"settled" | "grace-expired"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      settled.then(
        () => "settled" as const,
        () => "settled" as const,
      ),
      new Promise<"grace-expired">((resolve) => {
        timer = setTimeout(() => resolve("grace-expired"), graceMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
