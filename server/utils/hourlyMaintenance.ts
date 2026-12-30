import { isQueueAvailable } from "../services/jobQueue";
import { remindStalePendingReviews } from "../services/reviewNotifications";
import { logger } from "./logger";
import { sweepStalePdfUploads } from "./pdfUploadStore";
import { asJob } from "./queryStats";
import { checkAndTriggerIfNeeded } from "./sponsorMonitorJob";

const log = logger.child({ module: "HourlyMaintenance" });

/** Same minute as the hourly enrichment batch, so the database is woken once an hour, not five times. */
export const HOURLY_MAINTENANCE_CRON = "15 * * * *";

/**
 * Small background checks that used to run on their own timers (every 1, 30, 30 and 60 minutes).
 * Neon suspends after 5 idle minutes, so spreading them out kept the database permanently awake.
 */
export async function runHourlyMaintenance(): Promise<void> {
  const tasks: Array<[string, () => Promise<unknown>]> = [
    ["reviewReminders", () => remindStalePendingReviews()],
    // Loaded on use: the billing routes need Stripe configured at import, the scheduler must not.
    ["purchaseEmails", async () => (await import("../routes/billing")).retryPendingPurchaseEmails()],
    ["registerCheck", () => checkAndTriggerIfNeeded()],
  ];
  // Rows older than an hour are past the queue's retry window. Only the queue path writes them.
  if (isQueueAvailable()) tasks.push(["pdfUploadSweep", () => sweepStalePdfUploads(60 * 60 * 1000)]);

  for (const [name, run] of tasks) {
    try {
      await asJob(name, run);
    } catch (err) {
      log.error({ err, task: name }, "Hourly maintenance task failed.");
    }
  }
}
