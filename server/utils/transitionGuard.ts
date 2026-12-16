import { and, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { statesThatCanReach, type TransitionTable } from "@shared/stateTransitions";

/**
 * WHERE clause for `UPDATE ... SET status = <to>`: the row matches `identity` AND is in a
 * state the transition table allows to move to `to`.
 *
 * A blind `WHERE id = ?` lets a late or duplicate writer overwrite a terminal state
 * (a resolved incident reopened as auto-remediated, a cancelled watch marked notified,
 * a finished job audit set back to running). With this guard such a write simply
 * matches no row; callers use `.returning()` to learn whether the transition happened.
 */
export function transitionWhere<S extends string>(
  identity: SQL,
  statusColumn: AnyPgColumn,
  table: TransitionTable<S>,
  to: S,
): SQL {
  const allowedFrom = statesThatCanReach(table, to);
  // An empty IN () is invalid SQL. Nothing can reach `to`, so match no row.
  const guard = allowedFrom.length > 0 ? inArray(statusColumn, allowedFrom) : sql`false`;
  return and(identity, guard) as SQL;
}
