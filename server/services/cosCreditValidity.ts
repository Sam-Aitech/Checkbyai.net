import { and, eq, gt, notInArray, sql } from "drizzle-orm";
import { COS_DAILY_ENDED_STATUSES } from "@shared/cosDailyStatus";
import {
  cosCreditGrants,
  cosCreditValidityConfig,
  cosDailySubscriptions,
  cosDailyUsage,
  users,
} from "@shared/schema";
import { db } from "../db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type CosCreditExecutor = typeof db | Tx;

export const COS_DAILY_CREDIT_ALLOWANCE = 10;
export const COS_DAILY_PLAN_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;
export const COS_PACK_VALIDITY_MS = 24 * 60 * 60 * 1000;

export class CosUsageLimitExceededError extends Error {
  readonly statusCode = 429;

  constructor(message = "No CoS credits remain. Purchase credits or wait for your daily allowance to reset.") {
    super(message);
    this.name = "CosUsageLimitExceededError";
  }
}

export function utcUsageDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

export type AdminCreditOperation = "add" | "deduct" | "set";

export interface AdminCreditGrantBalance {
  id: number;
  creditsRemaining: number;
}

export interface AdminCreditAdjustmentPlan {
  creditsBefore: number;
  creditsAfter: number;
  singleCreditsAfter: number;
  grantBalances: AdminCreditGrantBalance[];
  expiringCreditsAdjusted: number;
}

function nonNegativeWhole(value: number | null | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

/**
 * Plan an admin adjustment against the same grant lots used by verification
 * and expiry. Lots must be ordered by expiry, earliest first.
 */
export function planAdminCreditBalanceAdjustment(
  currentCreditValue: number | null | undefined,
  singleCreditValue: number | null | undefined,
  inputLots: AdminCreditGrantBalance[],
  operation: AdminCreditOperation,
  amount: number,
): AdminCreditAdjustmentPlan {
  const creditsBefore = nonNegativeWhole(currentCreditValue);
  const singleCreditsBefore = Math.min(creditsBefore, nonNegativeWhole(singleCreditValue));
  const grantBalances = inputLots.map((lot) => ({
    id: lot.id,
    creditsRemaining: nonNegativeWhole(lot.creditsRemaining),
  }));
  const originalGrantTotal = grantBalances.reduce((total, lot) => total + lot.creditsRemaining, 0);

  // Repair any existing overhang before applying new admin credits. Otherwise
  // a stale lot could later consume credits that were added after a reset.
  let excessGrantCredits = Math.max(0, originalGrantTotal - (creditsBefore - singleCreditsBefore));
  for (const lot of grantBalances) {
    const reduction = Math.min(excessGrantCredits, lot.creditsRemaining);
    lot.creditsRemaining -= reduction;
    excessGrantCredits -= reduction;
    if (excessGrantCredits === 0) break;
  }

  const normalizedGrantTotal = grantBalances.reduce((total, lot) => total + lot.creditsRemaining, 0);
  const otherCreditsBefore = Math.max(0, creditsBefore - singleCreditsBefore - normalizedGrantTotal);
  const requested = nonNegativeWhole(amount);
  const creditsAfter = operation === "add"
    ? creditsBefore + requested
    : operation === "deduct"
      ? Math.max(0, creditsBefore - requested)
      : requested;

  let creditsToRemove = Math.max(0, creditsBefore - creditsAfter);
  for (const lot of grantBalances) {
    const reduction = Math.min(creditsToRemove, lot.creditsRemaining);
    lot.creditsRemaining -= reduction;
    creditsToRemove -= reduction;
    if (creditsToRemove === 0) break;
  }

  const otherCreditsRemoved = Math.min(creditsToRemove, otherCreditsBefore);
  creditsToRemove -= otherCreditsRemoved;
  const singleCreditsRemoved = Math.min(creditsToRemove, singleCreditsBefore);
  const singleCreditsAfter = singleCreditsBefore - singleCreditsRemoved;
  const grantTotalAfter = grantBalances.reduce((total, lot) => total + lot.creditsRemaining, 0);

  return {
    creditsBefore,
    creditsAfter,
    singleCreditsAfter,
    grantBalances,
    expiringCreditsAdjusted: originalGrantTotal - grantTotalAfter,
  };
}

/**
 * Migration 0034 records when the new credit expiry rules took effect. Publish
 * carries the table but not its seed row, so create the row on first use. The
 * insert is idempotent and never overwrites an existing timestamp.
 */
export async function getCosCreditValidityEffectiveAt(executor: CosCreditExecutor): Promise<Date> {
  const read = async () => {
    const [config] = await executor
      .select({ effectiveAt: cosCreditValidityConfig.effectiveAt })
      .from(cosCreditValidityConfig)
      .where(eq(cosCreditValidityConfig.id, 1))
      .limit(1);
    return config;
  };
  let config = await read();
  if (!config) {
    await executor
      .insert(cosCreditValidityConfig)
      .values({ id: 1, effectiveAt: new Date() })
      .onConflictDoNothing();
    config = await read();
  }
  if (!config) {
    throw new Error("CoS credit validity configuration could not be initialised; purchase fulfillment is paused.");
  }
  return config.effectiveAt;
}

/**
 * Expire unused new-term lots and remove only their remaining amount from the
 * aggregate wallet. Legacy credits and one-time single credits remain intact.
 */
export async function expireCosCreditGrants(executor: CosCreditExecutor, userId: string, now = new Date()): Promise<void> {
  const [owner] = await executor
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  if (!owner) return;

  const expired = await executor.execute(sql`
    WITH expired_lots AS MATERIALIZED (
      SELECT id, credits_remaining
        FROM cos_credit_grants
       WHERE user_id = ${userId}
         AND credits_remaining > 0
         AND expires_at <= ${now}
       FOR UPDATE
    ),
    cleared AS (
      UPDATE cos_credit_grants AS grants
         SET credits_remaining = 0
        FROM expired_lots
       WHERE grants.id = expired_lots.id
      RETURNING grants.id
    )
    SELECT COALESCE(SUM(expired_lots.credits_remaining), 0)::int AS expired_credits
      FROM expired_lots
  `);
  const expiredCredits = Number((expired.rows[0] as { expired_credits?: number } | undefined)?.expired_credits ?? 0);
  if (expiredCredits === 0) return;

  await executor
    .update(users)
    .set({
      credits: sql`GREATEST(
        COALESCE(${users.singleCredits}, 0),
        COALESCE(${users.credits}, 0) - ${expiredCredits}
      )`,
      updatedAt: now,
    })
    .where(eq(users.id, userId));
}

export async function grantExpiringCosCreditLot(
  executor: CosCreditExecutor,
  input: {
    userId: string;
    checkoutSessionId: string;
    packageType: string;
    credits: number;
    purchasedAt: Date;
  },
): Promise<void> {
  const [owner] = await executor
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, input.userId))
    .for("update");
  if (!owner) throw new Error("Cannot grant CoS credits to a missing account.");

  const expiresAt = new Date(input.purchasedAt.getTime() + COS_PACK_VALIDITY_MS);
  await executor.insert(cosCreditGrants).values({
    userId: input.userId,
    stripeSessionId: input.checkoutSessionId,
    packageType: input.packageType,
    creditsGranted: input.credits,
    creditsRemaining: input.credits,
    purchasedAt: input.purchasedAt,
    expiresAt,
  });
  await executor
    .update(users)
    .set({
      credits: sql`COALESCE(${users.credits}, 0) + ${input.credits}`,
      updatedAt: input.purchasedAt,
    })
    .where(eq(users.id, input.userId));
}

export async function grantCosDailySubscription(
  executor: CosCreditExecutor,
  input: {
    userId: string;
    stripeSubscriptionId: string;
    checkoutSessionId?: string | null;
    paidAt: Date;
  },
): Promise<void> {
  const validThrough = new Date(input.paidAt.getTime() + COS_DAILY_PLAN_VALIDITY_MS);
  await executor
    .insert(cosDailySubscriptions)
    .values({
      userId: input.userId,
      stripeSubscriptionId: input.stripeSubscriptionId,
      checkoutSessionId: input.checkoutSessionId ?? null,
      status: "active",
      validThrough,
      updatedAt: input.paidAt,
    })
    .onConflictDoUpdate({
      target: cosDailySubscriptions.stripeSubscriptionId,
      set: {
        userId: input.userId,
        checkoutSessionId: sql`COALESCE(${cosDailySubscriptions.checkoutSessionId}, ${input.checkoutSessionId ?? null})`,
        status: "active",
        validThrough: sql`GREATEST(${cosDailySubscriptions.validThrough}, ${validThrough})`,
        updatedAt: input.paidAt,
      },
    });
}

export async function updateCosDailySubscriptionStatus(
  stripeSubscriptionId: string,
  status: string,
): Promise<void> {
  await db
    .update(cosDailySubscriptions)
    .set({ status, updatedAt: new Date() })
    .where(eq(cosDailySubscriptions.stripeSubscriptionId, stripeSubscriptionId));
}

export async function chargeCosDailyAllowance(tx: Tx, userId: string, now = new Date()): Promise<void> {
  const activeSubscription = await tx
    .select({ id: cosDailySubscriptions.id })
    .from(cosDailySubscriptions)
    .where(and(
      eq(cosDailySubscriptions.userId, userId),
      gt(cosDailySubscriptions.validThrough, now),
      notInArray(cosDailySubscriptions.status, [...COS_DAILY_ENDED_STATUSES]),
    ))
    .limit(1);
  if (!activeSubscription.length) throw new CosUsageLimitExceededError();

  const usageDate = utcUsageDate(now);
  const usage = await tx.execute(sql`
    INSERT INTO cos_daily_usage (user_id, usage_date, checks_used, updated_at)
    VALUES (${userId}, ${usageDate}, 1, ${now})
    ON CONFLICT (user_id, usage_date) DO UPDATE
       SET checks_used = cos_daily_usage.checks_used + 1,
           updated_at = ${now}
     WHERE cos_daily_usage.checks_used < ${COS_DAILY_CREDIT_ALLOWANCE}
    RETURNING checks_used
  `);
  if (!usage.rows.length) throw new CosUsageLimitExceededError();
}

export async function chargeWalletCredit(
  tx: Tx,
  input: { userId: string; spendSingle?: boolean; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  const [owner] = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, input.userId))
    .for("update");
  if (!owner) throw new CosUsageLimitExceededError();

  if (input.spendSingle) {
    const [updated] = await tx
      .update(users)
      .set({
        credits: sql`GREATEST(COALESCE(${users.credits}, 0) - 1, 0)`,
        singleCredits: sql`GREATEST(COALESCE(${users.singleCredits}, 0) - 1, 0)`,
        updatedAt: now,
      })
      .where(and(
        eq(users.id, input.userId),
        gt(users.credits, 0),
        gt(users.singleCredits, 0),
        sql`NOT EXISTS (
          SELECT 1
            FROM cos_credit_grants
           WHERE user_id = ${input.userId}
             AND credits_remaining > 0
             AND expires_at > ${now}
        )`,
      ))
      .returning({ id: users.id });
    if (!updated) throw new CosUsageLimitExceededError();
    return;
  }

  const [lot] = await tx.execute(sql`
    SELECT id
      FROM cos_credit_grants
     WHERE user_id = ${input.userId}
       AND credits_remaining > 0
       AND expires_at > ${now}
     ORDER BY expires_at ASC, id ASC
     LIMIT 1
     FOR UPDATE
  `).then((result) => result.rows as Array<{ id: number }>);

  const [updatedUser] = await tx
    .update(users)
    .set({
      credits: sql`GREATEST(COALESCE(${users.credits}, 0) - 1, 0)`,
      updatedAt: now,
    })
    .where(and(
      eq(users.id, input.userId),
      sql`COALESCE(${users.credits}, 0) > COALESCE(${users.singleCredits}, 0)`,
    ))
    .returning({ id: users.id });
  if (!updatedUser) throw new CosUsageLimitExceededError();

  if (lot) {
    const [updatedGrant] = await tx
      .update(cosCreditGrants)
      .set({ creditsRemaining: sql`${cosCreditGrants.creditsRemaining} - 1` })
      .where(and(eq(cosCreditGrants.id, lot.id), gt(cosCreditGrants.creditsRemaining, 0)))
      .returning({ id: cosCreditGrants.id });
    if (!updatedGrant) throw new CosUsageLimitExceededError();
  }
}
