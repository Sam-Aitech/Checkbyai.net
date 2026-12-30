import { and, eq, ne } from "drizzle-orm";
import { csvArchive, sponsorChanges } from "@shared/schema";
import { db } from "../db";
import { logger } from "./logger";
import type { CsvDiffResult } from "./binaryRunner";
import type { SponsorChange } from "./sponsorListFetcher";
import { applyStateMachine, notifyReactivationWatchers } from "./sponsorStateMachine";

const log = logger.child({ module: "RegisterApply" });

/**
 * Applies one day's register at most once.
 *
 * The state machine treats a second absence as a confirmed removal, so running it twice on
 * the same day turned a first miss into a false REMOVED_REVOKED (and stored rating changes
 * twice). The archive's SYNCED flag is claimed in the same transaction as every status update
 * and change row, so a crash part-way saves nothing and the day can safely be retried.
 */
export async function applyRegisterOnce(
  diff: CsvDiffResult,
  date: string,
  fingerprintedCsvPath: string,
  options: { force?: boolean } = {},
): Promise<{ applied: boolean; changes: SponsorChange[] }> {
  let reactivated: string[] = [];

  const applied = await db.transaction(async (tx) => {
    const claimed = await tx
      .update(csvArchive)
      .set({ syncStatus: "SYNCED" })
      .where(and(eq(csvArchive.snapshotDate, date), ne(csvArchive.syncStatus, "SYNCED")))
      .returning({ id: csvArchive.id });
    if (claimed.length === 0 && !options.force) return null;
    return applyStateMachine(diff, date, fingerprintedCsvPath, {
      conn: tx,
      onReactivated: async (names) => { reactivated = names; },
    });
  });

  if (!applied) {
    log.info({ date }, "Register for this day is already applied; reusing its saved changes.");
    const saved = await db.select().from(sponsorChanges).where(eq(sponsorChanges.snapshotDate, date));
    return { applied: false, changes: saved as SponsorChange[] };
  }

  // Emails cannot be rolled back, so they go out only once the changes are committed.
  await notifyReactivationWatchers(reactivated);
  return { applied: true, changes: applied.changes };
}
