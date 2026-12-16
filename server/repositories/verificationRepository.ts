import { verificationResults, verificationAuditLog, users, trustedPatterns, type VerificationResult, type VerificationAuditLogEntry } from "@shared/schema";
import { db } from "../db";
import { eq, desc, gte, count, sql, isNull, and, getTableColumns, inArray } from "drizzle-orm";

export class VerificationRepository {
  async createVerificationResult(
    filename: string,
    result: string,
    confidence: number,
    metadata: any,
    analysisDetails: any,
    ipAddress?: string,
    userId?: string,
    receiptId?: string,
    documentHash?: string
  ): Promise<number> {
    const [verification] = await db
      .insert(verificationResults)
      .values({
        userId,
        filename,
        result,
        confidence,
        metadata,
        analysisDetails,
        ipAddress,
        receiptId,
        documentHash,
      })
      .returning();
    return verification.id;
  }

  async getVerificationsByUserId(userId: string, limit: number = 50): Promise<VerificationResult[]> {
    return await db
      .select()
      .from(verificationResults)
      .where(and(eq(verificationResults.userId, userId), isNull(verificationResults.deletedAt)))
      .orderBy(desc(verificationResults.verifiedAt))
      .limit(limit);
  }

  async getVerificationByReceiptId(receiptId: string): Promise<VerificationResult | undefined> {
    const [result] = await db
      .select()
      .from(verificationResults)
      .where(and(eq(verificationResults.receiptId, receiptId), isNull(verificationResults.deletedAt)));
    return result;
  }

  /**
   * Fallback lookup for GET /verify/status/:jobId once BullMQ has evicted
   * the job record (removeOnComplete/removeOnFail). The BullMQ jobId is
   * `verify-${documentHash.slice(0,16)}-${userId}` — a different format
   * from `receiptId` (`CBA-XXXXXXXX-XXXXXXXX`), so looking it up via
   * getVerificationByReceiptId() never matches; that bug made a completed
   * verification permanently report "not_found" once its job aged out.
   * Matches on the documentHash prefix + userId instead, taking the most
   * recent verification if the same document was checked more than once.
   */
  async getVerificationByDocHashPrefixAndUser(documentHashPrefix: string, userId: string): Promise<VerificationResult | undefined> {
    const [result] = await db
      .select()
      .from(verificationResults)
      .where(and(
        sql`${verificationResults.documentHash} LIKE ${documentHashPrefix + '%'}`,
        eq(verificationResults.userId, userId),
        isNull(verificationResults.deletedAt),
      ))
      .orderBy(desc(verificationResults.verifiedAt))
      .limit(1);
    return result;
  }

  async getAdminFlaggedVerificationByHash(documentHash: string): Promise<VerificationResult | undefined> {
    const [result] = await db
      .select()
      .from(verificationResults)
      .where(
        sql`${verificationResults.documentHash} = ${documentHash}
            AND ${verificationResults.adminStatus} = 'fake'
            AND ${verificationResults.adminFeedback} IS NOT NULL
            AND ${verificationResults.deletedAt} IS NULL`
      )
      .orderBy(desc(verificationResults.adminReviewedAt))
      .limit(1);
    return result;
  }

  async getAdminApprovedVerificationByHash(documentHash: string): Promise<VerificationResult | undefined> {
    const [result] = await db
      .select()
      .from(verificationResults)
      .where(
        sql`${verificationResults.documentHash} = ${documentHash}
            AND ${verificationResults.adminStatus} = 'approved'
            AND ${verificationResults.deletedAt} IS NULL`
      )
      .orderBy(desc(verificationResults.adminReviewedAt))
      .limit(1);
    return result;
  }

  async logVerificationAudit(entry: {
    verificationId: number;
    actorId: string;
    action: 'approve_genuine' | 'mark_fake' | 'delete' | 'restore';
    previousAdminStatus?: string | null;
    newAdminStatus?: string | null;
    previousDeletedAt?: Date | null;
    newDeletedAt?: Date | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await db.insert(verificationAuditLog).values({
      verificationId: entry.verificationId,
      actorId: entry.actorId,
      action: entry.action,
      previousAdminStatus: entry.previousAdminStatus ?? null,
      newAdminStatus: entry.newAdminStatus ?? null,
      previousDeletedAt: entry.previousDeletedAt ?? null,
      newDeletedAt: entry.newDeletedAt ?? null,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? {},
    });
  }

  async getVerificationAuditLog(verificationId: number, limit: number = 20): Promise<VerificationAuditLogEntry[]> {
    return await db
      .select()
      .from(verificationAuditLog)
      .where(eq(verificationAuditLog.verificationId, verificationId))
      .orderBy(desc(verificationAuditLog.createdAt))
      .limit(limit);
  }

  async getRecentActivity(limit: number = 20): Promise<VerificationResult[]> {
    return await db
      .select()
      .from(verificationResults)
      .where(isNull(verificationResults.deletedAt))
      .orderBy(desc(verificationResults.verifiedAt))
      .limit(limit);
  }

  async getVerificationById(id: number): Promise<VerificationResult | undefined> {
    const [result] = await db
      .select()
      .from(verificationResults)
      .where(and(eq(verificationResults.id, id), isNull(verificationResults.deletedAt)));
    return result;
  }

  async getPaginatedVerificationLogs(options: {
    page: number;
    limit: number;
    status?: string;
    startDate?: string;
    endDate?: string;
    search?: string;
    period?: string;
  }): Promise<{
    data: (VerificationResult & { userEmail?: string | null })[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const { page, limit, status, search, period } = options;
    let { startDate, endDate } = options;
    const offset = (page - 1) * limit;

    if (period) {
      const now = new Date();
      if (period === 'today') {
        const todayStr = now.toISOString().split('T')[0];
        startDate = todayStr;
        endDate = todayStr;
      } else {
        const days = period === '7d' ? 7 : period === '30d' ? 30 : period === '90d' ? 90 : null;
        if (days) {
          const from = new Date(now);
          from.setDate(from.getDate() - days);
          startDate = from.toISOString().split('T')[0];
          endDate = undefined;
        }
      }
    }

    const conditions = [isNull(verificationResults.deletedAt)];

    if (status && status !== 'all') {
      conditions.push(eq(verificationResults.result, status));
    }
    if (startDate) {
      conditions.push(gte(verificationResults.verifiedAt, new Date(startDate)));
    }
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      conditions.push(sql`${verificationResults.verifiedAt} <= ${end}`);
    }
    if (search) {
      conditions.push(sql`${verificationResults.filename} ILIKE ${'%' + search + '%'}`);
    }

    const whereClause = conditions.length > 0 ? sql`${sql.join(conditions, sql` AND `)}` : undefined;

    const [countResult] = await db
      .select({ count: count() })
      .from(verificationResults)
      .where(whereClause);

    const total = Number(countResult?.count || 0);

    const data = await db
      .select({
        ...getTableColumns(verificationResults),
        userEmail: users.email,
      })
      .from(verificationResults)
      .leftJoin(users, eq(verificationResults.userId, users.id))
      .where(whereClause)
      .orderBy(desc(verificationResults.verifiedAt))
      .limit(limit)
      .offset(offset);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getStats(): Promise<{
    trustedPatterns: number;
    verificationsToday: number;
    genuineVerified: number;
    suspiciousDetected: number;
    totalUsers: number;
    proUsers: number;
  }> {
    const today = new Date().toISOString().split('T')[0];

    const [
      trustedPatternsCount,
      verificationsToday,
      genuineVerified,
      suspiciousDetected,
      totalUsers,
      proUsers,
    ] = await Promise.all([
      db.select({ count: count() }).from(trustedPatterns).where(eq(trustedPatterns.status, 'active')),
      db.select({ count: count() }).from(verificationResults).where(and(gte(verificationResults.verifiedAt, new Date(today)), isNull(verificationResults.deletedAt))),
      db.select({ count: count() }).from(verificationResults).where(and(
        gte(verificationResults.verifiedAt, new Date(today)),
        isNull(verificationResults.deletedAt),
        eq(verificationResults.result, 'genuine'),
      )),
      db.select({ count: count() }).from(verificationResults).where(and(
        gte(verificationResults.verifiedAt, new Date(today)),
        isNull(verificationResults.deletedAt),
        eq(verificationResults.result, 'suspicious'),
      )),
      db.select({ count: count() }).from(users).where(isNull(users.deletedAt)),
      db.select({ count: count() }).from(users).where(and(
        inArray(users.subscriptionStatus, ['starter', 'pro', 'unlimited', 'enterprise']),
        isNull(users.deletedAt),
      )),
    ]);

    return {
      trustedPatterns: trustedPatternsCount[0].count,
      verificationsToday: verificationsToday[0].count,
      genuineVerified: genuineVerified[0].count,
      suspiciousDetected: suspiciousDetected[0].count,
      totalUsers: totalUsers[0].count,
      proUsers: proUsers[0].count,
    };
  }

  async updateVerificationFeedback(id: number, data: {
    adminStatus: string;
    adminFeedback?: string | null;
    adminReviewedBy: string;
    adminReviewedAt: Date;
    accuracyScore?: number | null;
    overrideResult?: string;
  }): Promise<VerificationResult> {
    const setFields: Record<string, any> = {
      adminStatus: data.adminStatus,
      adminFeedback: data.adminFeedback,
      adminReviewedBy: data.adminReviewedBy,
      adminReviewedAt: data.adminReviewedAt,
      accuracyScore: data.accuracyScore,
    };
    if (data.overrideResult) {
      setFields.result = data.overrideResult;
    }
    const [result] = await db
      .update(verificationResults)
      .set(setFields)
      .where(eq(verificationResults.id, id))
      .returning();
    return result;
  }

  /**
   * Applies an admin Genuine/Fake/pending decision as ONE statement, and only if the row is
   * still in the state the admin saw (`expected`). Two admins deciding the same result used
   * to both succeed (last write wins) and both email the customer; now the second one
   * matches no row and gets undefined back.
   *
   * When `finalise` is true the same statement moves the result to `admin_final`, so the
   * decision and the review state can no longer disagree after a partial failure.
   */
  async applyAdminFeedback(
    id: number,
    data: {
      adminStatus: string;
      adminFeedback?: string | null;
      adminReviewedBy: string;
      adminReviewedAt: Date;
      accuracyScore?: number | null;
      /** Note the customer can read. undefined leaves any existing note untouched. */
      customerNote?: string | null;
    },
    expected: { adminStatus: string | null | undefined; reviewState: string | null | undefined },
    finalise: boolean,
  ): Promise<VerificationResult | undefined> {
    const setFields: Record<string, any> = {
      adminStatus: data.adminStatus,
      adminFeedback: data.adminFeedback,
      adminReviewedBy: data.adminReviewedBy,
      adminReviewedAt: data.adminReviewedAt,
      accuracyScore: data.accuracyScore,
    };
    if (data.customerNote !== undefined) setFields.customerNote = data.customerNote;
    if (finalise) {
      setFields.reviewState = "admin_final";
      setFields.pendingReason = null;
      setFields.needsMoreInfo = false;
    }
    const [row] = await db
      .update(verificationResults)
      .set(setFields)
      .where(
        and(
          eq(verificationResults.id, id),
          sql`${verificationResults.adminStatus} IS NOT DISTINCT FROM ${expected.adminStatus ?? null}`,
          sql`${verificationResults.reviewState} IS NOT DISTINCT FROM ${expected.reviewState ?? null}`,
        ),
      )
      .returning();
    return row;
  }

  /** Records the first time the owner was shown the verdict (single-check show-once). Idempotent. */
  async markVerificationViewed(id: number, at: Date = new Date()): Promise<void> {
    await db
      .update(verificationResults)
      .set({ viewedAt: at })
      .where(and(eq(verificationResults.id, id), isNull(verificationResults.viewedAt)));
  }

  /** Saves (or clears with null) the note the owner reads in their account. Touches nothing else. */
  async setCustomerNote(id: number, customerNote: string | null): Promise<VerificationResult | undefined> {
    const [row] = await db
      .update(verificationResults)
      .set({ customerNote })
      .where(and(eq(verificationResults.id, id), isNull(verificationResults.deletedAt)))
      .returning();
    return row;
  }

  /** Moves a result to a review state; used when an admin decides or asks for more details. */
  async setVerificationReviewState(id: number, data: {
    reviewState: string;
    pendingReason?: string | null;
    needsMoreInfo?: boolean;
    customerNote?: string | null;
  }): Promise<VerificationResult | undefined> {
    const setFields: Record<string, any> = { reviewState: data.reviewState };
    if (data.customerNote !== undefined) setFields.customerNote = data.customerNote;
    if (data.pendingReason !== undefined) setFields.pendingReason = data.pendingReason;
    if (data.needsMoreInfo !== undefined) setFields.needsMoreInfo = data.needsMoreInfo;
    const [row] = await db
      .update(verificationResults)
      .set(setFields)
      .where(eq(verificationResults.id, id))
      .returning();
    return row;
  }

  /** Oldest-first queue of results waiting on an admin, with the owner's email. */
  async getPendingReviewQueue(limit: number): Promise<Array<VerificationResult & { userEmail: string | null }>> {
    const rows = await db
      .select({ ...getTableColumns(verificationResults), userEmail: users.email })
      .from(verificationResults)
      .leftJoin(users, eq(users.id, verificationResults.userId))
      .where(and(eq(verificationResults.reviewState, 'pending_review'), isNull(verificationResults.deletedAt)))
      .orderBy(verificationResults.verifiedAt)
      .limit(limit);
    return rows as Array<VerificationResult & { userEmail: string | null }>;
  }

  async getAdminFakeKnowledge(limit: number = 15): Promise<VerificationResult[]> {
    return await db
      .select()
      .from(verificationResults)
      .where(and(eq(verificationResults.adminStatus, 'fake'), isNull(verificationResults.deletedAt)))
      .orderBy(desc(verificationResults.adminReviewedAt))
      .limit(limit);
  }

  async deleteVerificationLog(id: number, deletedAt: Date = new Date()): Promise<void> {
    await db.update(verificationResults).set({ deletedAt }).where(eq(verificationResults.id, id));
  }

  async getVerificationLogsWithHITL(page: number, limit: number, adminStatus?: string): Promise<{
    data: VerificationResult[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const offset = (page - 1) * limit;

    const statusClause = adminStatus && adminStatus !== 'all'
      ? eq(verificationResults.adminStatus, adminStatus)
      : undefined;

    const whereClause = statusClause
      ? and(statusClause, isNull(verificationResults.deletedAt))
      : isNull(verificationResults.deletedAt);

    const [countResult] = await db
      .select({ count: count() })
      .from(verificationResults)
      .where(whereClause);

    const total = Number(countResult?.count || 0);

    const data = await db
      .select()
      .from(verificationResults)
      .where(whereClause)
      .orderBy(desc(verificationResults.verifiedAt))
      .limit(limit)
      .offset(offset);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }
}

export const verificationRepository = new VerificationRepository();
