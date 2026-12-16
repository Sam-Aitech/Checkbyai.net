import { adminAuditLog, type AdminAuditLogEntry, type InsertAdminAuditLog } from "@shared/schema";
import { db } from "../db";
import { and, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";

export type AdminAuditRecord = Omit<InsertAdminAuditLog, "id" | "occurredAt">;

export interface AdminAuditListOptions {
  limit: number;
  offset: number;
  actorId?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  outcome?: string;
  from?: Date;
  to?: Date;
}

export class AdminAuditRepository {
  /**
   * One row per request, keyed by request_id: the pre-handler 'intent' row and the
   * finish-time row are the same record. On conflict only the outcome-side columns are
   * updated; state captured earlier (before/after/body) is kept when the new value is null.
   */
  async record(entry: AdminAuditRecord): Promise<void> {
    await db
      .insert(adminAuditLog)
      .values(entry)
      .onConflictDoUpdate({
        target: adminAuditLog.requestId,
        set: {
          outcome: sql`excluded.outcome`,
          statusCode: sql`excluded.status_code`,
          action: sql`excluded.action`,
          targetType: sql`COALESCE(excluded.target_type, ${adminAuditLog.targetType})`,
          targetId: sql`COALESCE(excluded.target_id, ${adminAuditLog.targetId})`,
          beforeState: sql`COALESCE(excluded.before_state, ${adminAuditLog.beforeState})`,
          afterState: sql`COALESCE(excluded.after_state, ${adminAuditLog.afterState})`,
          requestBody: sql`COALESCE(excluded.request_body, ${adminAuditLog.requestBody})`,
          metadata: sql`COALESCE(${adminAuditLog.metadata}, '{}'::jsonb) || COALESCE(excluded.metadata, '{}'::jsonb)`,
        },
      });
  }

  async list(opts: AdminAuditListOptions): Promise<{ data: AdminAuditLogEntry[]; total: number }> {
    const conditions: SQL[] = [];
    if (opts.actorId) conditions.push(eq(adminAuditLog.actorId, opts.actorId));
    if (opts.action) conditions.push(eq(adminAuditLog.action, opts.action));
    if (opts.targetType) conditions.push(eq(adminAuditLog.targetType, opts.targetType));
    if (opts.targetId) conditions.push(eq(adminAuditLog.targetId, opts.targetId));
    if (opts.outcome) conditions.push(eq(adminAuditLog.outcome, opts.outcome));
    if (opts.from) conditions.push(gte(adminAuditLog.occurredAt, opts.from));
    if (opts.to) conditions.push(lte(adminAuditLog.occurredAt, opts.to));
    const where = conditions.length ? and(...conditions) : undefined;

    const [data, [{ count }]] = await Promise.all([
      db
        .select()
        .from(adminAuditLog)
        .where(where)
        .orderBy(desc(adminAuditLog.occurredAt), desc(adminAuditLog.id))
        .limit(opts.limit)
        .offset(opts.offset),
      db.select({ count: sql<number>`count(*)::int` }).from(adminAuditLog).where(where),
    ]);
    return { data, total: count };
  }
}

export const adminAuditRepository = new AdminAuditRepository();
