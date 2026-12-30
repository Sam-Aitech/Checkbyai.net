import type { Express } from "express";
import * as crypto from "crypto";
import Stripe from "stripe";
import { STRIPE_API_VERSION } from "../utils/stripeApiVersion";
import { db } from "../db";
import { sql, eq, and, inArray } from "drizzle-orm";
import { withRetry } from "../utils/dbRetry";
import {
  cosCreditGrants,
  users,
  processedCheckouts,
  companyWatches,
  sponsorCanonical,
  DEFAULT_NOTIF_PREFS,
} from "@shared/schema";
import { sendEmailReliably } from "../utils/resilientEmail";
import { buildPurchaseReceiptEmail } from "../utils/brandedEmails";
import { getAppUrl, getRedirectBaseUrl } from "../utils/appUrl";
import { isAuthenticated } from "../auth";
import { requireRole } from "../middleware/roleGuard";
import { checkoutLimiter, stripeKeyLimiter } from "../middleware/rateLimiter";
import { storage } from "../storage";
import { logger } from "../utils/logger";
import { getWatchLimit } from "../utils/tierConfig";
import { normalizeName, generateFingerprint } from "../utils/sponsorListFetcher";
import { success } from "../lib/response";
import { asyncHandler } from "../lib/errorHandler";
import { ApiError } from "../lib/apiError";
import { getCosCreditPackageGrant } from "../services/checkoutFulfillment";
import { getInvoiceSubscriptionId, getSubscriptionPlanTier, resolveStatusAfterPaidInvoice, selectStripePublishableKey } from "../services/checkoutFulfillment";
import {
  getCosCreditValidityEffectiveAt,
  grantCosDailySubscription,
  grantExpiringCosCreditLot,
  updateCosDailySubscriptionStatus,
} from "../services/cosCreditValidity";
import { BillingPayments, getPaymentNoticeState, markPaymentEmailSent, markPaymentNotificationStatus } from "../services/billingPayments";
import { isEmailConfigured } from "../utils/emailTransport";
import { invalidateUserCache } from "../utils/userCache";

/**
 * Best-effort: after a successful Notification Engine checkout, auto-create
 * a company_watches row for the company the user pre-selected on the sponsor
 * page. Idempotent (no-op if a watch already exists or limit is reached) and
 * never throws — failures are logged but never break the checkout flow.
 */
async function autoCreateWatchFromPayment(userId: string, companyName: string): Promise<{ created: boolean; reason: string }> {
  try {
    const trimmed = companyName.trim();
    if (!trimmed) return { created: false, reason: 'empty' };

    const normalized = normalizeName(trimmed);

    // Skip if user already has any watch (active or inactive) for this name
    const existing = await db
      .select({ id: companyWatches.id, isActive: companyWatches.isActive })
      .from(companyWatches)
      .where(and(
        eq(companyWatches.userId, userId),
        eq(companyWatches.organisationNameNormalized, normalized),
      ))
      .limit(1);
    if (existing.length > 0) {
      if (!existing[0].isActive) {
        await db.update(companyWatches)
          // A fresh start date: changes from while it was inactive must not be alerted.
          .set({ isActive: true, createdAt: new Date() })
          .where(eq(companyWatches.id, existing[0].id));
        logger.info({ userId, companyName: trimmed }, '[AutoWatch] Reactivated existing watch after payment');
        return { created: true, reason: 'reactivated' };
      } else {
        logger.info({ userId, companyName: trimmed }, '[AutoWatch] Watch already active, skipping');
        return { created: true, reason: 'already-active' };
      }
    }

    // Resolve the canonical sponsor — fingerprint first, then normalized scan
    type CanonicalRow = typeof sponsorCanonical.$inferSelect;
    const fp = generateFingerprint(trimmed, '', '');
    let match: CanonicalRow | null = (await db.select().from(sponsorCanonical)
      .where(eq(sponsorCanonical.fingerprint, fp)).limit(1))[0] ?? null;

    if (!match) {
      const candidates = await db.select().from(sponsorCanonical)
        .where(inArray(sponsorCanonical.status, ['ACTIVE', 'NEWLY_GRANTED', 'REMOVED_REVOKED', 'GRACE_PERIOD']));
      match = candidates.find(c => normalizeName(c.currentName) === normalized) ?? null;
    }

    if (!match) {
      logger.warn({ userId, companyName: trimmed }, '[AutoWatch] Company not found in sponsor register; skipping auto-watch');
      return { created: false, reason: 'not-found' };
    }

    // Respect the user's tier watch limit (defensive — usually first watch)
    const user = await storage.getUser(userId);
    const limit = getWatchLimit(user?.subscriptionStatus);
    if (limit !== -1) {
      const active = await db.select({ id: companyWatches.id }).from(companyWatches)
        .where(and(eq(companyWatches.userId, userId), eq(companyWatches.isActive, true)));
      if (active.length >= limit) {
        logger.warn({ userId, limit, current: active.length }, '[AutoWatch] Watch limit reached, skipping');
        return { created: false, reason: 'limit-reached' };
      }
    }

    await db.insert(companyWatches).values({
      userId,
      organisationName: match.currentName,
      organisationNameNormalized: normalized,
      townCity: match.townCity,
      fingerprint: match.fingerprint,
      isActive: true,
    });
    logger.info({ userId, companyName: match.currentName, fingerprint: match.fingerprint }, '[AutoWatch] Created watch from checkout companyName');
    return { created: true, reason: 'created' };
  } catch (err) {
    logger.error({ err, userId, companyName }, '[AutoWatch] Failed to auto-create watch from payment — non-fatal');
    return { created: false, reason: 'error' };
  }
}

/**
 * alert_annual/alert_annual_pro are billed once a year but modeled as a Stripe
 * subscription so the existing customer.subscription.deleted webhook can
 * auto-downgrade the user back to free at expiry, without a separate cron job.
 * Checkout's subscription_data has no cancel_at field, so this sets it (plus
 * packageType metadata, needed by the update/deleted webhook branch) via a
 * follow-up Subscriptions API call once the subscription id is known.
 * Best-effort — failures are logged but never break the checkout flow.
 */
async function scheduleAnnualPassExpiry(subscriptionId: string | null | undefined, userId: string, packageType: string): Promise<void> {
  if (!subscriptionId) return;
  try {
    await stripe.subscriptions.update(subscriptionId, {
      cancel_at: Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60,
      metadata: { userId, packageType },
    });
  } catch (err) {
    logger.error({ err, subscriptionId, userId, packageType }, '[AnnualPass] Failed to schedule expiry — non-fatal');
  }
}

/** Checkout cancel URL that preserves the buyer's funnel: COS credit SKUs
 * return to /cos-pricing, Alert-Pass SKUs to /pricing, keeping ?company=. */
function buildCheckoutCancelUrl(baseUrl: string, packageType: string, companyName: unknown): string {
  const COS_CREDIT_TYPES = ['cos_check_single', 'starter', 'pro', 'cos_daily', 'unlimited'];
  const funnelPath = COS_CREDIT_TYPES.includes(packageType) ? '/cos-pricing' : '/pricing';
  // Narrow unknown body input to a real string first: non-string values are
  // dropped instead of degrading to "[object Object]" in the URL.
  const companyText = typeof companyName === "string" ? companyName : "";
  let companyParam = '';
  if (companyText) {
    companyParam = '&company=' + encodeURIComponent(companyText.slice(0, 200));
  }
  return baseUrl + funnelPath + '?cancelled=1' + companyParam;
}

/** Maps a Stripe subscription's packageType metadata to the subscriptionStatus it grants. */
const subStatusForSubscriptionPackage = getSubscriptionPlanTier;

const LEGACY_STRIPE_PRODUCT_PACKAGE_TYPES: Record<string, string> = {
  'Starter Package': 'starter',
  'Pro Package': 'pro',
  'Unlimited Monthly': 'unlimited',
};

function resolveStripePackageType(price: Stripe.Price, product: Stripe.Product | string): string | undefined {
  return price.metadata?.packageType
    || (typeof product === 'object' ? product.metadata?.packageType : undefined)
    || (typeof product === 'object' ? LEGACY_STRIPE_PRODUCT_PACKAGE_TYPES[product.name] : undefined);
}

const CHECKOUT_HMAC_SECRET = process.env.CHECKOUT_HMAC_SECRET;
if (!CHECKOUT_HMAC_SECRET) {
  throw new Error("CHECKOUT_HMAC_SECRET is required");
}
const hmacSecret = CHECKOUT_HMAC_SECRET;

function signClientReferenceId(userId: string, packageType: string, companyName?: string): string {
  const encodedCompany = companyName ? encodeURIComponent(companyName) : '';
  const payload = encodedCompany
    ? `${userId}::${packageType}::${encodedCompany}`
    : `${userId}::${packageType}`;
    const hmac = crypto.createHmac('sha256', hmacSecret).update(payload).digest('hex').slice(0, 16);
  return `${payload}::${hmac}`;
}

function verifyClientReferenceId(clientRefId: string): { userId: string; packageType: string; companyName?: string } | null {
  try {
    const parts = clientRefId.split('::');
    let userId: string, packageType: string, signature: string, encodedCompany: string | undefined;

    if (parts.length === 3) {
      // Legacy format: userId::packageType::hmac16
      [userId, packageType, signature] = parts;
    } else if (parts.length === 4) {
      // Extended format: userId::packageType::encodedCompany::hmac16
      [userId, packageType, encodedCompany, signature] = parts;
    } else {
      return null;
    }

    if (!userId || !packageType || !signature || signature.length !== 16) return null;
    const payload = encodedCompany ? `${userId}::${packageType}::${encodedCompany}` : `${userId}::${packageType}`;
    const expected = crypto.createHmac('sha256', hmacSecret).update(payload).digest('hex').slice(0, 16);
    const sigBuf = Buffer.from(signature, 'hex');
    const expBuf = Buffer.from(expected, 'hex');
    if (sigBuf.length !== expBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    return {
      userId,
      packageType,
      ...(encodedCompany ? { companyName: decodeURIComponent(encodedCompany) } : {}),
    };
  } catch {
    return null;
  }
}

// The transaction-scoped executor `db.transaction(async (tx) => ...)` hands its
// callback — same query-builder surface as `db` itself, just bound to one tx.
type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Claims a checkout session for processing. Pass a transaction executor so the
 * claim commits or rolls back atomically with the credit/subscription grant it
 * gates — claiming via the bare `db` executor ahead of a *separate* grant
 * transaction is what let a mid-grant failure leave a session "claimed" with
 * no credits ever granted: Stripe's retry then saw the claim, skipped the
 * grant, and returned 200, silently swallowing the failure.
 */
async function tryClaimSession(sessionId: string, executor: DbOrTx = db): Promise<boolean> {
  const result = await executor.insert(processedCheckouts).values({ sessionId })
    .onConflictDoNothing().returning({ sessionId: processedCheckouts.sessionId });
  return result.length > 0;
}

async function isSessionProcessed(sessionId: string): Promise<boolean> {
  const [row] = await db
    .select({ sessionId: processedCheckouts.sessionId })
    .from(processedCheckouts)
    .where(eq(processedCheckouts.sessionId, sessionId));
  return !!row;
}

/**
 * Applies the entitlement grant for one packageType, run inside the caller's
 * claim transaction. Shared by the checkout.session.completed webhook and
 * GET /api/checkout/verify/:sessionId — both grant the same packageTypes from
 * a paid Stripe Checkout Session, differing only in where userId/session come
 * from (webhook metadata vs. signed client_reference_id).
 */
async function applyPackageGrant(
  tx: DbOrTx,
  userId: string,
  packageType: string | undefined,
  stripeSubscriptionId: string | null,
  stripeCustomerId: string | null,
  checkoutSessionId?: string,
  checkoutCreatedAt?: Date,
  paidAt = new Date(),
): Promise<void> {
  const base = { stripeSubscriptionId, stripeCustomerId, updatedAt: new Date() };
  const withNotifPrefs = { notifPrefs: sql`COALESCE(${users.notifPrefs}, ${JSON.stringify(DEFAULT_NOTIF_PREFS)}::jsonb)` };
  const cosCreditGrant = getCosCreditPackageGrant(packageType);

  if (cosCreditGrant !== null) {
    if (!checkoutSessionId || !checkoutCreatedAt) {
      throw new Error("CoS credit purchase is missing its Stripe checkout identity.");
    }
    const effectiveAt = await getCosCreditValidityEffectiveAt(tx);
    if (checkoutCreatedAt < effectiveAt) {
      // Paid sessions created before the new terms were installed can still be
      // fulfilled by webhooks/admin recovery; preserve their original balance.
      await tx.update(users).set({
        credits: sql`COALESCE(${users.credits}, 0) + ${cosCreditGrant}`,
        stripeCustomerId: sql`COALESCE(${users.stripeCustomerId}, ${stripeCustomerId})`,
        updatedAt: new Date(),
      }).where(eq(users.id, userId));
      return;
    }
    await grantExpiringCosCreditLot(tx, {
      userId,
      checkoutSessionId,
      packageType: packageType!,
      credits: cosCreditGrant,
      purchasedAt: paidAt,
    });
    await tx.update(users).set({
      stripeCustomerId: sql`COALESCE(${users.stripeCustomerId}, ${stripeCustomerId})`,
      updatedAt: new Date(),
    }).where(eq(users.id, userId));
    // COS-only credit packages (£24.99/50 or £39.99/100 checks). Do NOT write
    // subscriptionStatus: that field drives Alert-Pass tier resolution
    // (shared/planTiers.ts), and this buyer purchased COS credits, not
    // Alert-Pass monitoring — granting Alert-Pass-Starter perks here was a
    // stale coupling bug. COS access is already fully covered by `credits`.
  } else if (packageType === 'cos_daily') {
    if (!stripeSubscriptionId || !checkoutSessionId || !checkoutCreatedAt) {
      throw new Error("CoS monthly plan is missing its Stripe subscription identity.");
    }
    const effectiveAt = await getCosCreditValidityEffectiveAt(tx);
    if (checkoutCreatedAt < effectiveAt) {
      throw new Error("CoS monthly plan checkout predates the new offer.");
    }
    await grantCosDailySubscription(tx, {
      userId,
      stripeSubscriptionId,
      checkoutSessionId,
      paidAt,
    });
    await tx.update(users).set({
      stripeCustomerId: sql`COALESCE(${users.stripeCustomerId}, ${stripeCustomerId})`,
      updatedAt: paidAt,
    }).where(eq(users.id, userId));
  } else if (packageType === 'unlimited') {
    // New Unlimited Monthly checkouts require a monthly recurring price.
    // Preserve historical paid access and the accepted monitoring bundle.
    // This plan grants access directly rather than minting wallet credits.
    await tx.update(users).set({ ...base, subscriptionStatus: 'unlimited', cosCheckSubscription: true }).where(eq(users.id, userId));
  } else if (packageType === 'notification_starter') {
    await tx.update(users).set({ ...base, ...withNotifPrefs, subscriptionStatus: 'starter' }).where(eq(users.id, userId));
  } else if (packageType === 'notification_pro') {
    await tx.update(users).set({ ...base, ...withNotifPrefs, credits: sql`COALESCE(${users.credits}, 0) + 5`, subscriptionStatus: 'pro' }).where(eq(users.id, userId));
  } else if (packageType === 'alert_pass_monthly' || packageType === 'alert_pass_yearly') {
    // Auto-renewing subscription: no cancel_at. Renewal, past_due and cancellation are
    // handled by the subscription/invoice webhooks via the subscription's packageType metadata.
    await tx.update(users).set({ ...base, ...withNotifPrefs, subscriptionStatus: 'alert_pass' }).where(eq(users.id, userId));
  } else if (packageType === 'alert_annual') {
    await tx.update(users).set({ ...base, ...withNotifPrefs, subscriptionStatus: 'starter' }).where(eq(users.id, userId));
  } else if (packageType === 'alert_annual_pro') {
    await tx.update(users).set({ ...base, ...withNotifPrefs, subscriptionStatus: 'pro' }).where(eq(users.id, userId));
  } else if (packageType === 'cos_check_single') {
    await tx.update(users).set({
      credits: sql`COALESCE(${users.credits}, 0) + 1`,
      singleCredits: sql`COALESCE(${users.singleCredits}, 0) + 1`,
      stripeCustomerId: sql`COALESCE(${users.stripeCustomerId}, ${stripeCustomerId})`,
      updatedAt: new Date(),
    }).where(eq(users.id, userId));
  } else if (packageType === 'cos_check') {
    await tx.update(users).set({ cosCheckSubscription: true, cosCheckApproved: true, ipExempt: true, stripeCustomerId, updatedAt: new Date() }).where(eq(users.id, userId));
  } else {
    throw new Error("Unsupported paid package; no access granted");
  }
}

export async function cleanupOldProcessedCheckouts(): Promise<void> {
  // Financial replay guards must survive arbitrarily delayed webhook retries.
}

// Initialize Stripe
if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error('Missing required Stripe secret: STRIPE_SECRET_KEY');
}
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: STRIPE_API_VERSION,
});

interface PurchaseMeta {
  label: string;
  includes: string[];
  portal: string;
  /** Subscription-audit status written when the purchase changes the user's plan. */
  auditStatus?: string;
  auditReason?: string;
}

const COS_SINGLE_INCLUDES = ['1 CoS check', 'Your result is shown once on screen and also emailed to you'];

const PURCHASE_META: Record<string, PurchaseMeta> = {
  master: { label: 'Full CoS Review', includes: ['Priority human review', 'Phone consultation'], portal: '/verify' },
  cos_check_single: { label: 'CoS Check (single)', includes: COS_SINGLE_INCLUDES, portal: '/verify' },
  starter: { label: 'CoS Check Starter', includes: ['50 CoS checks', 'Clear result: Genuine or Fake', 'Unclear documents are reviewed by our team'], portal: '/verify', auditStatus: 'starter', auditReason: 'Checkout: CoS Check Starter' },
  pro: { label: 'CoS Check Pro', includes: ['100 CoS checks', 'Clear result: Genuine or Fake', 'Unclear documents are reviewed by our team'], portal: '/verify', auditStatus: 'pro', auditReason: 'Checkout: CoS Check Pro' },
  unlimited: { label: 'CoS Check Unlimited', includes: ['Unlimited CoS checks while your subscription is active', 'Genuine or Fake result with an all-checks-passed confirmation', 'Unclear documents are reviewed by our team'], portal: '/verify', auditStatus: 'unlimited', auditReason: 'Checkout: CoS Check Unlimited' },
  cos_daily: { label: 'CoS Daily Credits Monthly', includes: ['10 CoS credits per UTC day for 30 days', 'Unused daily credits expire at 00:00 UTC and do not roll over', 'CoS verification only — no Sponsor Monitor watchlist', 'Monthly subscription, auto-renews; cancel anytime'], portal: '/verify' },
  cos_check: { label: 'COS Check Subscription', includes: ['CoS checks included'], portal: '/verify' },
  notification_starter: { label: 'Notification Engine Starter', includes: ['2 companies on your watch list', 'Same-day alerts'], portal: '/sponsor-monitor', auditStatus: 'starter', auditReason: 'Checkout: Sponsor Monitor Starter' },
  notification_pro: { label: 'Notification Engine Pro', includes: ['5 CoS checks per month', '5 companies on your watch list', 'Twice-daily alerts (07:00 and 19:00 UTC)'], portal: '/sponsor-monitor', auditStatus: 'pro', auditReason: 'Checkout: Sponsor Monitor Pro' },
  alert_pass_monthly: { label: 'Alert Pass (Monthly)', includes: ['Up to 3 employers on your watch list', 'Email and text alerts the morning after the nightly register check', 'Monthly subscription, auto-renews; cancel anytime'], portal: '/sponsor-monitor', auditStatus: 'alert_pass', auditReason: 'Checkout: Alert Pass Monthly' },
  alert_pass_yearly: { label: 'Alert Pass (Yearly)', includes: ['Up to 3 employers on your watch list', 'Email and text alerts the morning after the nightly register check', 'Yearly subscription, auto-renews; cancel anytime'], portal: '/sponsor-monitor', auditStatus: 'alert_pass', auditReason: 'Checkout: Alert Pass Yearly' },
  alert_annual: { label: 'Alert Pass (Annual)', includes: ['1 company on your watch list for a year', 'Same-day alerts'], portal: '/sponsor-monitor', auditStatus: 'starter', auditReason: 'Checkout: Alert Pass Annual' },
  alert_annual_pro: { label: 'Alert Pass Pro (Annual)', includes: ['5 companies on your watch list for a year', 'Twice-daily alerts (07:00 and 19:00 UTC)'], portal: '/sponsor-monitor', auditStatus: 'pro', auditReason: 'Checkout: Alert Pass Pro Annual' },
};

function formatAmount(amountTotal: number | null | undefined, currency: string | null | undefined): string | null {
  if (typeof amountTotal !== 'number') return null;
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: (currency || 'gbp').toUpperCase() }).format(amountTotal / 100);
  } catch {
    return null;
  }
}

async function resolveInvoiceUrl(invoice: unknown): Promise<string | null> {
  if (!invoice) return null;
  try {
    const resolved = typeof invoice === 'string' ? await stripe.invoices.retrieve(invoice) : (invoice as Stripe.Invoice);
    return resolved.hosted_invoice_url ?? null;
  } catch (err) {
    logger.warn({ err }, '[Subscription] Could not resolve Stripe invoice URL — email sent without it');
    return null;
  }
}

/**
 * Sends the purchase emails. Returns whether the CUSTOMER email was delivered,
 * so the caller can release its once-only marker and let a retry try again.
 */
async function sendSubscriptionNotifications(
  userId: string,
  packageType: string,
  session: { amount_total?: number | null; currency?: string | null; invoice?: unknown; created?: number },
  sessionEmail?: string,
  sessionId?: string,
): Promise<boolean> {
  const meta = PURCHASE_META[packageType];
  if (!meta) return true;

  const notice = sessionId ? await getPaymentNoticeState(sessionId) : undefined;
  if (notice?.customer_email_sent && notice.admin_email_sent) {
    await markPaymentNotificationStatus(sessionId!, "sent");
    return true;
  }
  if (!(await isEmailConfigured())) {
    if (sessionId) await markPaymentNotificationStatus(sessionId, "unconfigured");
    return false;
  }
  const adminEmail = process.env.ADMIN_EMAIL;

  let userEmail = sessionEmail;
  if (!userEmail) {
    try {
      const user = await storage.getUser(userId);
      userEmail = user?.email ?? undefined;
    } catch (err) {
      logger.error({ err }, '[Subscription] Failed to fetch user email for notifications');
    }
  }

  const planName = meta.label;
  const creditsAdded = packageType === 'cos_check_single' ? 1 : (getCosCreditPackageGrant(packageType) ?? null);
  // Once-per-checkout delivery must have a stable payload across retries.
  // The live balance can change after the customer spends credits.
  const creditBalance = sessionId ? null : creditsAdded ? await storage.getCredits(userId).catch(() => null) : null;
  let creditExpiryText: string | null = null;
  if (sessionId && (packageType === 'starter' || packageType === 'pro')) {
    const [grant] = await db
      .select({ expiresAt: cosCreditGrants.expiresAt })
      .from(cosCreditGrants)
      .where(eq(cosCreditGrants.stripeSessionId, sessionId))
      .limit(1);
    if (grant) {
      creditExpiryText = new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
      }).format(grant.expiresAt) + ' UTC';
    }
  }
  const invoiceUrl = await resolveInvoiceUrl(session.invoice);

  const adminHtml = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
      <div style="background:linear-gradient(135deg,#1d4ed8 0%,#3b82f6 100%);padding:28px;border-radius:10px 10px 0 0;">
        <h1 style="color:#fff;margin:0;text-align:center;font-size:20px;">&#127881; New Subscriber</h1>
      </div>
      <div style="background:#fff;padding:28px;border:1px solid #e0e0e0;border-top:none;border-radius:0 0 10px 10px;">
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr><td style="padding:8px 12px;color:#666;border-bottom:1px solid #f0f0f0;">Plan</td><td style="padding:8px 12px;color:#1d4ed8;font-weight:bold;border-bottom:1px solid #f0f0f0;">${planName}</td></tr>
          <tr><td style="padding:8px 12px;color:#666;border-bottom:1px solid #f0f0f0;">Package Type</td><td style="padding:8px 12px;color:#333;border-bottom:1px solid #f0f0f0;">${packageType}</td></tr>
          <tr><td style="padding:8px 12px;color:#666;border-bottom:1px solid #f0f0f0;">User Email</td><td style="padding:8px 12px;color:#333;border-bottom:1px solid #f0f0f0;">${userEmail || "unknown"}</td></tr>
          <tr><td style="padding:8px 12px;color:#666;border-bottom:1px solid #f0f0f0;">User ID</td><td style="padding:8px 12px;color:#999;font-family:monospace;font-size:12px;border-bottom:1px solid #f0f0f0;">${userId}</td></tr>
          <tr><td style="padding:8px 12px;color:#666;">Purchased at</td><td style="padding:8px 12px;color:#333;">${session.created ? new Date(session.created * 1000).toISOString() : "Unavailable"}</td></tr>
        </table>
      </div>
    </div>`;

  const sends: Array<Promise<boolean>> = [];
  let userSend: Promise<boolean> | null = null;

  if (adminEmail && !notice?.admin_email_sent) {
    sends.push(
      sendEmailReliably(
        { from: "CheckByAI <alerts@checkbyai.net>", to: [adminEmail], subject: `Paid purchase: ${planName} (${userEmail || userId})`, html: adminHtml },
        "[Subscription:Admin]",
        sessionId ? `checkout/${sessionId}/admin` : undefined,
      ).then(async sent => {
        if (sent && sessionId) await markPaymentEmailSent(sessionId, "admin");
        return sent;
      }),
    );
  }

  if (userEmail && !notice?.customer_email_sent) {
    const receipt = buildPurchaseReceiptEmail({
      planName,
      amountText: formatAmount(session.amount_total, session.currency),
      creditsAdded,
      creditBalance,
      includes: [
        ...meta.includes,
        ...(creditExpiryText ? ['Unused credits expire 24 hours after payment.'] : []),
      ],
      creditExpiryText,
      invoiceUrl,
      ctaUrl: `${getAppUrl()}${meta.portal}`,
    });
    userSend = sendEmailReliably(
      { from: "CheckByAI <no-reply@checkbyai.net>", to: [userEmail], subject: receipt.subject, html: receipt.html },
      "[Subscription:User]",
      sessionId ? `checkout/${sessionId}/customer` : undefined,
    ).then(async sent => {
      if (sent && sessionId) await markPaymentEmailSent(sessionId, "customer");
      return sent;
    });
    sends.push(userSend);
  } else if (!userEmail) {
    logger.error({ userId, packageType }, '[Subscription] No email address for buyer — purchase email NOT sent');
  }

  const results = await Promise.all(sends);
  const userSent = notice?.customer_email_sent || (userSend ? await userSend : false);
  if (sessionId) {
    const state = await getPaymentNoticeState(sessionId);
    await markPaymentNotificationStatus(sessionId,
      state?.admin_email_sent && state.customer_email_sent ? "sent" : !adminEmail || !userEmail ? "unconfigured" : "failed");
  }
  logger.info({ packageType, user: userEmail || userId, allSent: results.every(Boolean), userSent }, `[Subscription] Emails for ${packageType}`);
  return userSent;
}

interface FulfillParams {
  session: any;
  userId: string;
  packageType: string;
  companyName?: string;
  source: 'stripe_webhook' | 'checkout_verify' | 'admin_backfill';
  eventId?: string;
}

const AUTO_WATCH_TYPES = ['notification_starter', 'notification_pro', 'alert_annual', 'alert_annual_pro', 'alert_pass_monthly', 'alert_pass_yearly'];

/** Plans closed to NEW buyers. Existing subscribers/pass holders keep their entitlements. */
const RETIRED_PACKAGE_TYPES = ['alert_annual', 'alert_annual_pro', 'notification_starter'];

/**
 * Grants a paid (non-master) Checkout session exactly once, runs the grant's
 * one-time side effects, then makes sure the customer's receipt went out.
 * Shared by the webhook, GET /api/checkout/verify/:sessionId and the admin backfill.
 */
async function fulfillAndNotify(p: FulfillParams): Promise<{ granted: boolean; watch?: { created: boolean; reason: string } }> {
  const result = await billingPayments.process(p.session, p.source === 'admin_backfill',
    p.source === 'stripe_webhook' ? 'stripe' : p.source, p.userId);
  return { granted: result.granted, watch: result.watch as { created: boolean; reason: string } | undefined };
}

export const retryPendingPurchaseEmails = () => billingPayments.retryPendingNotifications();

const billingPayments = new BillingPayments({
  stripe, verifyReference: verifyClientReferenceId, grant: applyPackageGrant,
  notify: async (userId, _name, packageType, email, sessionId) => {
    if (!sessionId) throw new Error("Purchase confirmation requires a checkout ID");
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    await sendSubscriptionNotifications(userId, packageType, session, email, sessionId);
  },
  afterGrant: async (binding, session) => {
    if ((binding.packageType === 'alert_annual' || binding.packageType === 'alert_annual_pro') && session.subscription) {
      const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
      await scheduleAnnualPassExpiry(subscriptionId, binding.userId, binding.packageType);
    }
    return AUTO_WATCH_TYPES.includes(binding.packageType) && binding.companyName
      ? autoCreateWatchFromPayment(binding.userId, binding.companyName) : {};
  },
});

export function registerBillingRoutes(app: Express): void {
  billingPayments.registerAdminRoutes(app);
  app.post('/api/stripe-webhook', async (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;

    try {
      const rawBody = (req as any).rawBody;
      if (!process.env.STRIPE_WEBHOOK_SECRET) {
        logger.error(
          'Webhook error: STRIPE_WEBHOOK_SECRET is not set. ' +
          'All plan activations via webhook are failing. ' +
          'Set STRIPE_WEBHOOK_SECRET to the whsec_... value from Stripe dashboard → Webhooks.'
        );
        return res.status(500).send('Webhook secret not configured');
      }
      event = stripe.webhooks.constructEvent(rawBody, sig!, process.env.STRIPE_WEBHOOK_SECRET);
    } catch (err: unknown) {
      if (!(req as any).rawBody) {
        logger.error('Webhook error: rawBody not available — ensure express.json verify callback is configured');
      }
      logger.error({ err: err instanceof Error ? err.message : err }, 'Webhook signature verification failed');
      return res.status(400).send('Webhook signature verification failed');
    }

    try {
    switch (event.type) {
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as any;
        const customerId = typeof subscription.customer === 'string'
          ? subscription.customer
          : subscription.customer?.id;

        if (customerId) {
          const user = await storage.getUserByStripeCustomerId(customerId);
          if (user) {
            const subPkgType = subscription.metadata?.packageType;
            if (subPkgType === 'cos_daily') {
              await updateCosDailySubscriptionStatus(subscription.id, subscription.status);
              invalidateUserCache(user.id);
              break;
            }
            const prevStatus = user.subscriptionStatus || 'free';
            if (subscription.status === 'active') {
              if (subPkgType === 'cos_check') {
                await storage.updateCosCheckSubscription(user.id, true);
              } else {
                const subStatus = subStatusForSubscriptionPackage(subPkgType);
                if (!subStatus) break;
                // An update for an older subscription must not overwrite the plan of the one
                // the user holds now (same rule as the cancellation branch below).
                if (user.stripeSubscriptionId && user.stripeSubscriptionId !== subscription.id) break;
                await storage.updateUserSubscription(user.id, {
                  subscriptionStatus: subStatus,
                  stripeSubscriptionId: subscription.id,
                  stripeCustomerId: customerId,
                });
                if (subPkgType === 'unlimited') {
                  await storage.updateCosCheckSubscription(user.id, true);
                }
                storage.logSubscriptionChange({
                  userId: user.id,
                  changedBy: 'stripe',
                  source: 'stripe_webhook',
                  previousStatus: prevStatus,
                  newStatus: subStatus,
                  reason: `Stripe subscription active (${event.type})`,
                  metadata: { stripeEventId: event.id, subscriptionId: subscription.id, packageType: subPkgType },
                }).catch((err) => { logger.error({ err }, "Failed to log subscription change"); });
              }
            } else if (subscription.status === 'canceled' || subscription.status === 'unpaid' || event.type === 'customer.subscription.deleted') {
              if (subPkgType === 'cos_check') {
                await storage.updateCosCheckSubscription(user.id, false);
              } else {
                if (!subStatusForSubscriptionPackage(subPkgType)) break;
                if (user.stripeSubscriptionId && user.stripeSubscriptionId !== subscription.id) break;
                await storage.updateUserSubscription(user.id, {
                  subscriptionStatus: 'free',
                  stripeSubscriptionId: null,
                });
                if (subPkgType === 'unlimited') {
                  await storage.updateCosCheckSubscription(user.id, false);
                }
                storage.logSubscriptionChange({
                  userId: user.id,
                  changedBy: 'stripe',
                  source: 'stripe_webhook',
                  previousStatus: prevStatus,
                  newStatus: 'free',
                  reason: `Stripe subscription ${subscription.status} (${event.type})`,
                  metadata: { stripeEventId: event.id, subscriptionId: subscription.id, packageType: subPkgType },
                }).catch((err) => { logger.error({ err }, "Failed to log subscription change"); });
              }
            }
          }
        }
        break;
      }
      case 'invoice.payment_succeeded': {
        const invoice = event.data.object as any;
        const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
        const invoiceSubscriptionId = getInvoiceSubscriptionId(invoice);
        if (customerId && invoiceSubscriptionId) {
          const user = await withRetry(() => storage.getUserByStripeCustomerId(customerId), 'webhook-invoice-user-fetch');
          if (user) {
            const billingReason = invoice.billing_reason;
            const subMeta = (invoice.parent?.subscription_details?.metadata ?? invoice.lines?.data?.[0]?.metadata ?? {}) as Record<string, string>;
            const linePackageType = subMeta.packageType;
            if (
              linePackageType === 'cos_daily' &&
              (billingReason === 'subscription_create' || billingReason === 'subscription_cycle')
            ) {
              const paidAtSeconds = Number(invoice.status_transitions?.paid_at);
              const paidAt = Number.isFinite(paidAtSeconds) && paidAtSeconds > 0
                ? new Date(paidAtSeconds * 1000)
                : new Date();
              const renewed = await db.transaction(async tx => {
                if (!(await tryClaimSession(`invoice:${invoice.id}:cos_daily`, tx))) return false;
                await grantCosDailySubscription(tx, {
                  userId: user.id,
                  stripeSubscriptionId: invoiceSubscriptionId,
                  paidAt,
                });
                return true;
              });
              if (renewed) {
                invalidateUserCache(user.id);
                storage.logSubscriptionChange({
                  userId: user.id,
                  changedBy: 'stripe',
                  source: 'stripe_webhook',
                  previousStatus: user.subscriptionStatus || 'free',
                  newStatus: user.subscriptionStatus || 'free',
                  reason: 'CoS Daily Credits subscription payment (+10 daily credits for 30 days)',
                  metadata: { stripeEventId: event.id, invoiceId: invoice.id, subscriptionId: invoiceSubscriptionId, packageType: 'cos_daily' },
                }).catch((err) => { logger.error({ err }, "Failed to log subscription change"); });
              }
              break;
            }
            if (user.stripeSubscriptionId && user.stripeSubscriptionId !== invoiceSubscriptionId) break;
            if (user.subscriptionStatus && user.subscriptionStatus !== 'free') {
              // A successful payment after a failed one ('past_due') restores the tier.
              const restoredStatus = resolveStatusAfterPaidInvoice(user.subscriptionStatus, linePackageType) ?? user.subscriptionStatus;
              await storage.updateUserSubscription(user.id, {
                subscriptionStatus: restoredStatus,
                stripeSubscriptionId: invoiceSubscriptionId,
                stripeCustomerId: customerId,
              });
              if (restoredStatus !== user.subscriptionStatus) {
                invalidateUserCache(user.id);
                storage.logSubscriptionChange({
                  userId: user.id,
                  changedBy: 'stripe',
                  source: 'stripe_webhook',
                  previousStatus: user.subscriptionStatus,
                  newStatus: restoredStatus,
                  reason: 'Stripe invoice payment succeeded after a failed payment',
                  metadata: { stripeEventId: event.id, invoiceId: invoice.id, packageType: linePackageType },
                }).catch((err) => { logger.error({ err }, "Failed to log subscription change"); });
              } else if (user.subscriptionStatus === 'past_due') {
                logger.warn({ userId: user.id, invoiceId: invoice.id, packageType: linePackageType }, '[Billing] Paid invoice for a past_due user but the package type is unknown; tier not restored');
              }

              // ── Phase 3A: Monthly credit top-up for notification_pro renewals ──
              // notification_pro grants 5 CoS credits per billing cycle.
              // Only fires on renewal invoices (billing_reason='subscription_cycle'), not the first payment.
              const isNotifPro = linePackageType === 'notification_pro';
              if (isNotifPro && billingReason === 'subscription_cycle') {
                const added = await db.transaction(async tx => {
                  if (!(await tryClaimSession(`invoice:${invoice.id}:notification_pro`, tx))) return false;
                  await tx.update(users).set({ credits: sql`COALESCE(${users.credits},0)+5`, updatedAt: new Date() }).where(eq(users.id,user.id));
                  return true;
                });
                invalidateUserCache(user.id);
                if (!added) break;
                storage.logSubscriptionChange({
                  userId: user.id,
                  changedBy: 'stripe',
                  source: 'stripe_webhook',
                  previousStatus: user.subscriptionStatus,
                  newStatus: user.subscriptionStatus,
                  reason: 'Monthly notification_pro credit top-up (+5 credits)',
                  metadata: { stripeEventId: event.id, invoiceId: invoice.id, creditsAdded: 5 },
                }).catch((err) => { logger.error({ err }, "Failed to log subscription change"); });
                logger.info({ userId: user.id }, '[Billing] Added 5 monthly credits to notification_pro user');
              }
            }
          }
        }
        break;
      }
      case 'invoice.payment_failed': {
        const invoice = event.data.object as any;
        const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
        if (customerId) {
          const user = await storage.getUserByStripeCustomerId(customerId);
          if (user) {
            const invoiceSubscriptionId = getInvoiceSubscriptionId(invoice);
            const subMeta = (invoice.parent?.subscription_details?.metadata ?? invoice.lines?.data?.[0]?.metadata ?? {}) as Record<string, string>;
            if (subMeta.packageType === 'cos_daily') {
              if (invoiceSubscriptionId) await updateCosDailySubscriptionStatus(invoiceSubscriptionId, 'past_due');
              break;
            }
            if (!invoiceSubscriptionId || (user.stripeSubscriptionId && user.stripeSubscriptionId !== invoiceSubscriptionId)) break;
            const prevStatus = user.subscriptionStatus || 'free';
            await storage.updateUserSubscription(user.id, {
              subscriptionStatus: 'past_due',
            });
            storage.logSubscriptionChange({
              userId: user.id,
              changedBy: 'stripe',
              source: 'stripe_webhook',
              previousStatus: prevStatus,
              newStatus: 'past_due',
              reason: 'Stripe invoice payment failed',
              metadata: { stripeEventId: event.id, invoiceId: invoice.id },
            }).catch((err) => { logger.error({ err }, "Failed to log subscription change"); });
          }
        }
        break;
      }
      case 'checkout.session.async_payment_succeeded':
      case 'checkout.session.completed': {
        const session = event.data.object as any;
        if (session.payment_status === 'paid') await billingPayments.process(session);
        break;
      }
    }
    } catch (err: unknown) {
      logger.error({ err: err instanceof Error ? err.message : err, eventType: event.type, eventId: event.id }, 'Webhook handler failed processing event');
      return res.status(500).send('Webhook handler error');
    }

    res.json({ received: true });
  });

  app.get('/api/packages', asyncHandler(async (req, res) => {
    const products = await stripe.products.list({ active: true, limit: 100 });
    const prices = await stripe.prices.list({ active: true, limit: 100 });

    const productsMap = new Map();
    for (const product of products.data) {
      const productPrices = prices.data
        .filter(p => p.product === product.id)
        .map(p => ({
          id: p.id,
          unit_amount: p.unit_amount,
          currency: p.currency,
          recurring: p.recurring,
          metadata: p.metadata,
        }));

      if (productPrices.length > 0) {
        const packageType = product.metadata?.packageType || LEGACY_STRIPE_PRODUCT_PACKAGE_TYPES[product.name];
        productsMap.set(product.id, {
          id: product.id,
          name: product.name,
          description: product.description,
          metadata: {
            ...product.metadata,
            ...(packageType ? { packageType } : {}),
          },
          prices: productPrices,
        });
      }
    }

    success(res, { packages: Array.from(productsMap.values()) });
  }));

  // Stripe Customer Portal — lets paid users self-serve: update card, view
  // invoices, cancel subscription. Returns a short-lived portal URL.
  app.post('/api/billing/portal', isAuthenticated, checkoutLimiter, asyncHandler(async (req: any, res) => {
    const user = await storage.getUser(req.user.id);
    if (!user?.stripeCustomerId) {
      throw new ApiError(400, 'No active subscription found. Subscribe to a plan first.');
    }
    const baseUrl = getRedirectBaseUrl(req);
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: `${baseUrl}/pro-dashboard`,
    });
    success(res, { url: portalSession.url });
  }));

  app.post('/api/checkout/sign', isAuthenticated, checkoutLimiter, asyncHandler(async (req: any, res) => {
    const userId = req.user.id;
    const { packageType, companyName } = req.body;
    const validTypes = ['starter', 'pro', 'unlimited', 'cos_daily', 'master', 'notification_pro'];
    if (!packageType || !validTypes.includes(packageType)) {
      throw new ApiError(400, 'Invalid package type');
    }
    const clientReferenceId = signClientReferenceId(userId, packageType, companyName || undefined);
    success(res, { clientReferenceId });
  }));

  app.post('/api/checkout/credits', isAuthenticated, checkoutLimiter, asyncHandler(async (req: any, res) => {
    const userId = req.user.id;
    const { priceId, packageType, companyName } = req.body;

    if (!priceId || !packageType) {
      throw new ApiError(400, 'Missing priceId or packageType');
    }
    if (packageType === 'unlimited') {
      throw new ApiError(410, 'Legacy Unlimited Monthly is no longer available for new purchases.');
    }

    if (packageType === 'starter' || packageType === 'pro' || packageType === 'cos_daily') {
      const notReady = () =>
        new ApiError(503, 'CoS credit terms are not ready for checkout. No charge has been created.');
      try {
        await getCosCreditValidityEffectiveAt(db);
      } catch (err) {
        // Keep the customer-facing 503, but record the real cause (connection,
        // permissions, missing table) so it is not hidden behind the message.
        logger.error({ err, userId, packageType }, '[Checkout] Could not read or initialise CoS credit validity configuration');
        throw notReady();
      }
    }

    const user = await storage.getUser(userId);
    if (!user) {
      throw new ApiError(404, 'User not found');
    }

    if (!user.email) {
      throw new ApiError(400, 'Email required for checkout');
    }

    let customerId = user.stripeCustomerId;
    if (customerId) {
      // A stored customer can become invalid when switching from Stripe
      // Sandbox/Test mode to Live mode (or when a customer is deleted). Do
      // not send that stale ID to Checkout: Stripe returns "No such
      // customer" and the payment button fails before a session is created.
      try {
        const existingCustomer = await stripe.customers.retrieve(customerId);
        if ('deleted' in existingCustomer && existingCustomer.deleted) {
          logger.warn(
            { userId, staleCustomerId: customerId },
            '[Checkout] Stored Stripe customer is deleted; creating a replacement',
          );
          customerId = null;
        }
      } catch (err: any) {
        const isMissingCustomer =
          err?.code === 'resource_missing' ||
          err?.statusCode === 404 ||
          err?.status === 404;
        if (!isMissingCustomer) throw err;

        logger.warn(
          { userId, staleCustomerId: customerId },
          '[Checkout] Stored Stripe customer is not in the active account; creating a replacement',
        );
        customerId = null;
      }
    }

    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || undefined,
        metadata: { userId },
      });
      await storage.updateUserStripeCustomer(userId, customer.id);
      customerId = customer.id;
    }

    // The client picks priceId+packageType itself (from GET /api/packages), so
    // verify the price it's paying for actually is the package it claims to be
    // before we ever create a session metadata later grants entitlement from —
    // otherwise a user could pay for a cheap price while asserting an expensive
    // packageType and still receive full entitlement.
    let priceForValidation: Stripe.Price;
    try {
      priceForValidation = await stripe.prices.retrieve(priceId, { expand: ['product'] });
    } catch {
      throw new ApiError(400, 'Invalid priceId');
    }
    const priceProduct = priceForValidation.product as Stripe.Product | string;
    const actualPackageType = resolveStripePackageType(priceForValidation, priceProduct);
    if (actualPackageType === "unlimited" && (
      priceForValidation.type !== "recurring" || priceForValidation.recurring?.interval !== "month"
      || priceForValidation.recurring?.interval_count !== 1
    )) {
      throw new ApiError(503, "Unlimited Monthly needs a configured monthly recurring Stripe price. No charge has been created.");
    }
    if (RETIRED_PACKAGE_TYPES.includes(packageType)) {
      throw new ApiError(410, 'This plan is no longer on sale. Please choose Alert Pass.');
    }
    if ((packageType === 'alert_pass_monthly' || packageType === 'alert_pass_yearly')
      && (priceForValidation.currency !== 'gbp' || priceForValidation.type !== 'recurring'
        || priceForValidation.unit_amount !== (packageType === 'alert_pass_monthly' ? 499 : 2999)
        || priceForValidation.recurring?.interval !== (packageType === 'alert_pass_monthly' ? 'month' : 'year'))) {
      throw new ApiError(503, 'The selected Alert Pass price does not match the published offer. No charge has been created.');
    }
    const expectedPrice = packageType === 'starter'
      ? { amount: 2499, type: 'one_time' }
      : packageType === 'pro'
        ? { amount: 3999, type: 'one_time' }
        : packageType === 'cos_daily'
          ? { amount: 9999, type: 'monthly' }
          : null;
    if (expectedPrice) {
      const validAmount = priceForValidation.unit_amount === expectedPrice.amount && priceForValidation.currency === 'gbp';
      const validBilling = expectedPrice.type === 'one_time'
        ? priceForValidation.type === 'one_time'
        : priceForValidation.type === 'recurring'
          && priceForValidation.recurring?.interval === 'month'
          && priceForValidation.recurring?.interval_count === 1;
      if (!validAmount || !validBilling) {
        throw new ApiError(503, 'The selected CoS price does not match the published offer. No charge has been created.');
      }
    }
    if (actualPackageType !== packageType) {
      throw new ApiError(400, 'Package type does not match the selected price');
    }

    // alert_annual/alert_annual_pro are billed once a year but modeled as a
    // Stripe subscription with a hard cancel_at 12 months out — this lets the
    // existing customer.subscription.deleted webhook auto-downgrade the user
    // back to free at expiry instead of needing a separate cron job.
    const isSubscription = priceForValidation.type === 'recurring';
    const baseUrl = getRedirectBaseUrl(req);
    const cancelUrl = buildCheckoutCancelUrl(baseUrl, packageType, companyName);

    const commonParams = {
      customer: customerId,
      payment_method_types: ['card' as const],
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: cancelUrl,
      metadata: { userId, packageType, ...(companyName ? { companyName: String(companyName).slice(0, 300) } : {}) },
    };

    const session = isSubscription
      ? await stripe.checkout.sessions.create({
          ...commonParams,
          mode: 'subscription',
          subscription_data: {
            metadata: { userId, packageType },
          },
        })
      : await stripe.checkout.sessions.create({
          ...commonParams,
          mode: 'payment',
          // One-time payments get a Stripe invoice (hosted link goes in our receipt
          // email) and Stripe's own receipt, instead of depending on Dashboard settings.
          invoice_creation: { enabled: true },
          payment_intent_data: { receipt_email: user.email },
        });

    success(res, { url: session.url, sessionId: session.id });
  }));

  // Idempotent repair for purchases whose receipt email never went out (see
  // notifyPurchaseOnce). Re-runs the same fulfil-and-notify path for recent paid
  // sessions straight from Stripe: sessions already granted are not granted twice,
  // and sessions already emailed are not emailed twice.
  app.post('/api/admin/billing/resend-purchase-emails', requireRole("admin"), asyncHandler(async (req: any, res) => {
    // Limit this legacy bulk-email operation to recent purchases. Financial
    // replay markers themselves are permanent, regardless of this scan window.
    const hours = Math.min(Math.max(parseInt(String(req.body?.hours ?? 36), 10) || 36, 1), 36);
    const dryRun = req.body?.dryRun === true;
    const created = Math.floor((Date.now() - hours * 3600 * 1000) / 1000);
    const summary = { scanned: 0, skipped: 0, processed: 0, failed: 0, dryRun, sessions: [] as Array<{ sessionId: string; packageType: string; userId: string }> };

    for await (const session of stripe.checkout.sessions.list({ created: { gte: created }, limit: 100 })) {
      summary.scanned++;
      if (summary.scanned > 500) break;
      const userId = session.metadata?.userId;
      const packageType = session.metadata?.packageType;
      if (session.payment_status !== 'paid' || !userId || !packageType || packageType === 'master' || !PURCHASE_META[packageType]) {
        summary.skipped++;
        continue;
      }
      summary.sessions.push({ sessionId: session.id, packageType, userId });
      if (dryRun) continue;
      try {
        await fulfillAndNotify({ session, userId, packageType, companyName: session.metadata?.companyName, source: 'admin_backfill' });
        summary.processed++;
      } catch (err) {
        summary.failed++;
        logger.error({ err, sessionId: session.id }, '[Backfill] Failed to fulfil/notify session');
      }
    }
    success(res, summary);
  }));

  app.get('/api/credits', isAuthenticated, asyncHandler(async (req: any, res) => {
    const userId = req.user.id;
    const entitlement = await storage.getCosEntitlement(userId);
    if (!entitlement) {
      throw new ApiError(404, "User not found");
    }
    success(res, entitlement);
  }));

  app.get('/api/checkout/verify/:sessionId', isAuthenticated, checkoutLimiter, asyncHandler(async (req: any, res) => {
    const { sessionId } = req.params;
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.payment_status === 'paid') {
      const outcome = await billingPayments.process(session, false, "checkout_verify", req.user.id);
      if (outcome.status !== "fulfilled" || !outcome.binding) throw new ApiError(409, "Purchase requires administrator review");
      const { userId: sessionUserId, packageType, companyName } = outcome.binding;
      const watchCreated = outcome.watch?.created;
      const watchReason = outcome.watch?.reason;
      const entitlement = await storage.getCosEntitlement(sessionUserId);
      const user = await storage.getUser(sessionUserId);
      const [creditGrant] =
        packageType === 'starter' || packageType === 'pro'
          ? await db
              .select({ expiresAt: cosCreditGrants.expiresAt })
              .from(cosCreditGrants)
              .where(eq(cosCreditGrants.stripeSessionId, session.id))
              .limit(1)
          : [];

      success(res, {
        success: true,
        packageType,
        credits: entitlement?.credits ?? 0,
        cosDailyCreditsRemaining: entitlement?.cosDailyCreditsRemaining ?? 0,
        cosDailyPlanValidThrough: entitlement?.cosDailyPlanValidThrough ?? null,
        creditExpiresAt: creditGrant?.expiresAt?.toISOString() ?? null,
        subscriptionStatus: user?.subscriptionStatus,
        amountTotal: (session as any).amount_total ?? null,
        currency: (session as any).currency ?? 'gbp',
        customerEmail: (session as any).customer_details?.email ?? (session as any).customer_email ?? user?.email ?? null,
        sessionId: session.id,
        ...(companyName ? { companyName } : {}),
        ...(watchCreated !== undefined ? { watchCreated, watchReason } : {}),
      });
    } else {
      success(res, { success: false, status: session.payment_status });
    }
  }));

  app.get('/api/stripe/publishable-key', stripeKeyLimiter, asyncHandler(async (req, res) => {
    let key: string | undefined;
    try {
      key = selectStripePublishableKey(process.env.STRIPE_SECRET_KEY,
        [process.env.STRIPE_PUBLISHABLE_KEY, process.env.VITE_STRIPE_PUBLIC_KEY]);
      if (!key) {
        const { getStripePublishableKey } = await import('../stripeClient');
        key = selectStripePublishableKey(process.env.STRIPE_SECRET_KEY, [await getStripePublishableKey()]);
      }
    } catch {
      throw new ApiError(503, "Checkout configuration unavailable: configure a browser key matching the backend payment mode");
    }
    if (!key) throw new ApiError(503, "Checkout browser key is not configured");
    success(res, { publishableKey: key });
  }));
}
