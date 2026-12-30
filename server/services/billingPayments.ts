import Stripe from "stripe";
import type { Express } from "express";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db";
import { users, processedCheckouts, subscriptionAuditLog, paidSubmissions } from "@shared/schema";
import { requireRole } from "../middleware/roleGuard";
import { asyncHandler } from "../lib/errorHandler";
import { ApiError } from "../lib/apiError";
import { success } from "../lib/response";
import { logger } from "../utils/logger";
import { isEmailConfigured } from "../utils/emailTransport";
import { invalidateUserCache } from "../utils/userCache";
import { getCosCreditPackageGrant, selectStripePublishableKey } from "./checkoutFulfillment";
import { getAppUrl } from "../utils/appUrl";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;
type Binding = { userId: string; packageType: string; companyName?: string };
const REVIEW_REASONS = new Set([
  "Purchased product has no trusted package mapping", "Purchased product does not match checkout package",
  "Purchase requires manual review: expected exactly one package", "Invalid checkout account reference",
  "Conflicting checkout account references", "No verified account binding; administrator recovery required",
  "Checkout account no longer exists", "Account is restricted; administrator review required",
]);
// Review failures an administrator can resolve by choosing the owning account.
const LINKABLE_REASONS = new Set([
  "No verified account binding; administrator recovery required", "Checkout account no longer exists",
]);
const reviewError = (message: string, packageType: string) => Object.assign(new Error(message), { packageType });
const failedPackageType = (err: unknown): string | null =>
  err instanceof Error && typeof (err as { packageType?: unknown }).packageType === "string" ? (err as unknown as { packageType: string }).packageType : null;
const reviewReason = (err: unknown) => err instanceof Error && REVIEW_REASONS.has(err.message)
  ? err.message : "Stripe lookup could not be completed; refresh or review manually";
type LedgerRow = {
  session_id: string; user_id: string | null; package_type: string | null;
  fulfillment_status: string; notification_status: string;
  customer_email_sent: boolean; admin_email_sent: boolean;
};
export const LEGACY_BILLING_LINKS: Readonly<Record<string, string>> = {
  starter: "https://buy.stripe.com/3cIeVec9k1pz2uQdIveZ203",
  pro: "https://buy.stripe.com/fZufZi4GSfgp1qMfQDeZ201",
  unlimited: "https://buy.stripe.com/dRm3cw7T41pz8Te5bZeZ202",
  notification_starter: "https://buy.stripe.com/8x24gAb5g6JTglG5bZeZ204",
  notification_pro: "https://buy.stripe.com/aFa00kflwd8h4CYcEreZ205",
};
const LEGACY_PRODUCT_TYPES: Readonly<Record<string, string>> = {
  "Starter Package": "starter", "Pro Package": "pro", "Unlimited Monthly": "unlimited",
};
export const BILLING_PACKAGES = new Set([
  "starter", "pro", "unlimited", "notification_starter", "notification_pro",
  "alert_annual", "alert_annual_pro", "alert_pass_monthly", "alert_pass_yearly", "cos_check_single", "cos_check", "cos_daily", "master",
]);
export function validatePurchasedPackage(actual: string | null, claimed?: string | null): string {
  if (!actual || !BILLING_PACKAGES.has(actual)) throw new Error("Purchased product has no trusted package mapping");
  if (claimed && claimed !== actual) throw new Error("Purchased product does not match checkout package");
  return actual;
}
/** CoS Check purchases (credit packs, single check, unlimited, Pro). Not Sponsor Monitor or consultation. */
const isCosPackage = (packageType: string | null): boolean =>
  !!packageType && !/^(notification_|alert_)/.test(packageType) && packageType !== "master";
/** The label an admin sees for a check: the decision if there is one, else what it is waiting on. */
function checkStatus(reviewState: string | null, adminStatus: string | null, result: string): string {
  if (reviewState === "pending_review") return "waiting for review";
  if (adminStatus === "fake") return "fake";
  if (adminStatus === "approved") return "genuine";
  return result;
}
let ledgerReady: Promise<void> | undefined;
export function ensurePaymentLedger(): Promise<void> {
  return ledgerReady ??= db.execute(sql`
    CREATE TABLE IF NOT EXISTS billing_payments (
      session_id varchar PRIMARY KEY, user_id varchar, package_type varchar, amount_total integer,
      currency varchar NOT NULL DEFAULT 'gbp', payment_status varchar NOT NULL,
      fulfillment_status varchar NOT NULL DEFAULT 'pending', notification_status varchar NOT NULL DEFAULT 'pending',
      customer_email_sent boolean NOT NULL DEFAULT false, admin_email_sent boolean NOT NULL DEFAULT false,
      notification_locked_until timestamptz, purchased_at timestamptz NOT NULL,
      fulfilled_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now()
    )
  `).then(async () => {
    await db.execute(sql`CREATE INDEX IF NOT EXISTS billing_payments_user_idx ON billing_payments(user_id)`);
  }).catch(err => { ledgerReady = undefined; throw err; });
}
export async function getPaymentNoticeState(sessionId: string): Promise<LedgerRow | undefined> {
  const result = await db.execute(sql`SELECT * FROM billing_payments WHERE session_id=${sessionId}`);
  return result.rows[0] as LedgerRow | undefined;
}
export async function markPaymentEmailSent(sessionId: string, recipient: "admin" | "customer"): Promise<void> {
  if (recipient === "admin") {
    await db.execute(sql`UPDATE billing_payments SET admin_email_sent=true,updated_at=now() WHERE session_id=${sessionId}`);
  } else {
    await db.execute(sql`UPDATE billing_payments SET customer_email_sent=true,updated_at=now() WHERE session_id=${sessionId}`);
  }
}
export async function markPaymentNotificationStatus(sessionId: string, status: string): Promise<void> {
  // 'sent' is final. A slow first attempt that fails after a retry already delivered the
  // confirmation must not flip it back to 'failed', or the retry sweep would send it again.
  await db.execute(sql`UPDATE billing_payments SET notification_status=${status},updated_at=now() WHERE session_id=${sessionId} AND notification_status!='sent'`);
}
interface Dependencies {
  stripe: Stripe;
  verifyReference: (value: string) => Binding | null;
  grant: (
    tx: Executor,
    userId: string,
    packageType: string,
    subscriptionId: string | null,
    customerId: string | null,
    checkoutSessionId: string,
    checkoutCreatedAt: Date,
    paidAt: Date,
  ) => Promise<void>;
  notify: (userId: string, name: string, packageType: string, email?: string, sessionId?: string) => Promise<void>;
  afterGrant: (binding: Binding, session: Stripe.Checkout.Session) => Promise<{ created?: boolean; reason?: string }>;
}
const stripeId = (value: unknown): string | null =>
  typeof value === "string" ? value : (value as { id?: string } | null)?.id ?? null;

export class BillingPayments {
  constructor(private readonly dependencies: Dependencies) {}
  private async validatePayment(session: Stripe.Checkout.Session): Promise<Date> {
    if (session.payment_status !== "paid") throw new ApiError(409, "Payment is not paid");
    let paidAt = new Date(session.created * 1000);
    if (session.subscription) {
      const subscription = await this.dependencies.stripe.subscriptions.retrieve(stripeId(session.subscription)!);
      if (subscription.status !== "active" && subscription.status !== "trialing") {
        throw new ApiError(409, "Subscription is no longer active; administrator review required");
      }
    }
    if (session.payment_intent) {
      const payment = await this.dependencies.stripe.paymentIntents.retrieve(stripeId(session.payment_intent)!, { expand: ["latest_charge"] });
      const charge = typeof payment.latest_charge === "object" ? payment.latest_charge : null;
      if (payment.status !== "succeeded" || !charge || charge.amount_refunded > 0 || charge.disputed) {
        throw new ApiError(409, "Payment is refunded, disputed, or not captured; review required");
      }
      if (charge.created > 0) paidAt = new Date(charge.created * 1000);
    }
    return paidAt;
  }
  private async webhookConfiguration() {
    const endpoints = await this.dependencies.stripe.webhookEndpoints.list({ limit: 100 });
    const endpoint = endpoints.data.find(e => e.url === `${getAppUrl()}/api/stripe-webhook` && e.status === "enabled" && e.livemode);
    const required: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
      "checkout.session.completed", "checkout.session.async_payment_succeeded",
      "customer.subscription.updated", "customer.subscription.deleted", "invoice.payment_succeeded", "invoice.payment_failed",
    ];
    return { endpoint, required, ready: !!endpoint && (endpoint.enabled_events.includes("*") || required.every(e => endpoint.enabled_events.includes(e))) };
  }
  /** `adminUserId` is an administrator's explicit choice of owner. It only fills a missing or deleted
   *  binding: a live account named by Stripe metadata or the signed reference is never overridden. */
  async resolve(session: Stripe.Checkout.Session, allowReceiptEmail = false, adminUserId?: string) {
    await ensurePaymentLedger();
    const { stripe, verifyReference } = this.dependencies;
    const lines = await stripe.checkout.sessions.listLineItems(session.id, { limit: 10, expand: ["data.price.product"] });
    if (lines.has_more || lines.data.length !== 1 || lines.data[0].quantity !== 1) {
      throw new Error("Purchase requires manual review: expected exactly one package");
    }
    const price = lines.data[0].price;
    const product = price?.product;
    let actual = price?.metadata?.packageType ||
      (typeof product === "object" && !("deleted" in product)
        ? product.metadata?.packageType || LEGACY_PRODUCT_TYPES[product.name] : null) || null;
    if (!actual && session.payment_link) {
      const link = await stripe.paymentLinks.retrieve(stripeId(session.payment_link)!);
      actual = Object.entries(LEGACY_BILLING_LINKS).find(([, url]) => url === link.url)?.[0] ?? null;
    }
    const reference = session.client_reference_id ? verifyReference(session.client_reference_id) : null;
    if (session.client_reference_id && !reference) throw new Error("Invalid checkout account reference");
    if (reference && session.metadata?.userId && reference.userId !== session.metadata.userId) {
      throw new Error("Conflicting checkout account references");
    }
    const packageType = validatePurchasedPackage(actual, session.metadata?.packageType || reference?.packageType);
    let userId = session.metadata?.userId || reference?.userId;
    if (!userId) {
      const recorded = await getPaymentNoticeState(session.id);
      if (recorded?.fulfillment_status === "fulfilled" && recorded.user_id) userId = recorded.user_id;
    }
    if (!userId && stripeId(session.customer)) {
      const matches = await db.select().from(users).where(and(eq(users.stripeCustomerId, stripeId(session.customer)!), isNull(users.deletedAt))).limit(2);
      if (matches.length === 1 && matches[0].isVerified) userId = matches[0].id;
    }
    if (!userId && allowReceiptEmail) {
      const email = session.customer_details?.email || session.customer_email;
      if (email) {
        const matches = await db.select().from(users).where(and(
          sql`lower(${users.email})=lower(${email})`, eq(users.isVerified, true), isNull(users.deletedAt),
        )).limit(2);
        if (matches.length === 1) userId = matches[0].id;
      }
    }
    if (!userId && adminUserId) userId = adminUserId;
    if (!userId) throw reviewError("No verified account binding; administrator recovery required", packageType);
    const findUser = (id: string) => db.select().from(users).where(and(eq(users.id, id), isNull(users.deletedAt)));
    let [user] = await findUser(userId);
    if (!user && adminUserId && adminUserId !== userId) {
      userId = adminUserId;
      [user] = await findUser(userId);
    }
    if (!user) throw reviewError("Checkout account no longer exists", packageType);
    if (user.isRestricted) throw new Error("Account is restricted; administrator review required");
    const adminLinked = !!adminUserId && userId === adminUserId && userId !== (session.metadata?.userId || reference?.userId);
    return { user, adminLinked, binding: { userId, packageType, companyName: session.metadata?.companyName || reference?.companyName } };
  }
  private async record(session: Stripe.Checkout.Session, binding?: Binding, executor: Executor = db) {
    await executor.execute(sql`
      INSERT INTO billing_payments(session_id,user_id,package_type,amount_total,currency,payment_status,purchased_at)
      VALUES(${session.id},${binding?.userId ?? null},${binding?.packageType ?? null},
        ${session.amount_total},${session.currency || "gbp"},${session.payment_status},to_timestamp(${session.created}))
      ON CONFLICT(session_id) DO UPDATE SET user_id=COALESCE(billing_payments.user_id,EXCLUDED.user_id),
        package_type=COALESCE(billing_payments.package_type,EXCLUDED.package_type),
        payment_status=EXCLUDED.payment_status,updated_at=now()
    `);
  }
  async process(session: Stripe.Checkout.Session, allowReceiptEmail = false, actor = "stripe", expectedUserId?: string, adminUserId?: string) {
    await ensurePaymentLedger();
    let resolved: Awaited<ReturnType<BillingPayments["resolve"]>>;
    try { resolved = await this.resolve(session, allowReceiptEmail, adminUserId); }
    catch (err) {
      if (!(err instanceof Error) || !REVIEW_REASONS.has(err.message)) throw err;
      await this.record(session);
      await db.execute(sql`UPDATE billing_payments SET fulfillment_status='unmatched',updated_at=now()
        WHERE session_id=${session.id} AND fulfillment_status!='fulfilled'`);
      logger.warn({ sessionId: session.id }, "[Billing] Paid checkout needs administrator review");
      if (actor !== "stripe") throw new ApiError(409, reviewReason(err));
      return { granted: false, status: "unmatched" };
    }
    if (expectedUserId && expectedUserId !== resolved.binding.userId) throw new ApiError(403, "Session does not belong to this user");
    const paidAt = await this.validatePayment(session);
    const { binding, user, adminLinked } = resolved;
    const granted = await db.transaction(async tx => {
      const [current] = await tx.select().from(users).where(eq(users.id, binding.userId)).for("update");
      if (!current || current.deletedAt || current.isRestricted) throw new Error("Account cannot receive purchased access");
      await this.record(session, binding, tx);
      const claim = await tx.insert(processedCheckouts).values({ sessionId: session.id })
        .onConflictDoNothing().returning({ sessionId: processedCheckouts.sessionId });
      if (claim.length) {
        if (binding.packageType === "master") {
          await tx.insert(paidSubmissions).values({
            userId: binding.userId, email: user.email || "", packageType: "full", paymentStatus: "paid",
            stripeSessionId: session.id, priority: true, phoneConsultationRequested: true,
          });
        } else {
          await this.dependencies.grant(
            tx,
            binding.userId,
            binding.packageType,
            stripeId(session.subscription),
            stripeId(session.customer),
            session.id,
            new Date(session.created * 1000),
            paidAt,
          );
        }
        const [updated] = await tx.select({ status: users.subscriptionStatus }).from(users).where(eq(users.id, binding.userId));
        await tx.insert(subscriptionAuditLog).values({
          userId: binding.userId, changedBy: actor, source: actor === "stripe" ? "stripe_webhook" : "system",
          previousStatus: current.subscriptionStatus || "free", newStatus: updated?.status || "free",
          reason: `Paid checkout fulfilled: ${binding.packageType}${adminLinked ? " (account chosen by administrator)" : ""}`,
          metadata: { sessionId: session.id, packageType: binding.packageType, ...(adminLinked ? { adminLinked: true } : {}), creditsAdded: getCosCreditPackageGrant(binding.packageType) ?? (binding.packageType === "cos_check_single" ? 1 : undefined) },
        });
      }
      await tx.execute(sql`UPDATE billing_payments SET fulfillment_status='fulfilled',fulfilled_at=COALESCE(fulfilled_at,now()),
        updated_at=now() WHERE session_id=${session.id}`);
      return claim.length > 0;
    });
    invalidateUserCache(binding.userId);
    let watch: { created?: boolean; reason?: string } = {};
    try { watch = await this.dependencies.afterGrant(binding, session); }
    catch (err) { logger.error({ err, sessionId: session.id }, "[Billing] Post-payment setup requires retry"); }
    await this.dispatchNotifications(session.id);
    return { granted, status: "fulfilled", binding, watch };
  }
  /**
   * Re-sends confirmations that failed. Runs from the hourly maintenance slot; it was a
   * 60-second timer, which alone kept the database awake whenever the app was.
   */
  async retryPendingNotifications() {
    await ensurePaymentLedger();
    const pending = await db.execute(sql`SELECT session_id FROM billing_payments WHERE fulfillment_status='fulfilled'
      AND notification_status!='sent' ORDER BY purchased_at LIMIT 20`);
    for (const row of pending.rows) await this.dispatchNotifications(String(row.session_id), false);
  }
  /** @param retrySoon Try once more in a few minutes on failure, so a buyer need not wait for the hourly sweep. */
  async dispatchNotifications(sessionId: string, retrySoon = true) {
    const lock = await db.execute(sql`UPDATE billing_payments SET notification_locked_until=now()+interval '2 minutes'
      WHERE session_id=${sessionId} AND fulfillment_status='fulfilled' AND notification_status!='sent'
      AND (notification_locked_until IS NULL OR notification_locked_until<now()) RETURNING session_id`);
    if (!lock.rows.length) return;
    try {
      const row = await getPaymentNoticeState(sessionId);
      if (row?.user_id && row.package_type) {
        await this.dependencies.notify(row.user_id, row.package_type.replaceAll("_", " "), row.package_type, undefined, sessionId);
      }
    } catch (err) {
      await markPaymentNotificationStatus(sessionId, "failed");
      logger.error({ err, sessionId }, "[Billing] Confirmation delivery failed; retained for retry");
    } finally {
      await db.execute(sql`UPDATE billing_payments SET notification_locked_until=NULL WHERE session_id=${sessionId}`);
    }
    if (retrySoon && (await getPaymentNoticeState(sessionId))?.notification_status !== "sent") {
      setTimeout(() => {
        this.dispatchNotifications(sessionId, false)
          .catch((err) => logger.error({ err, sessionId }, "[Billing] Confirmation retry failed"));
      }, 3 * 60_000).unref();
    }
  }
  registerAdminRoutes(app: Express) {
    app.get("/api/admin/billing/payments", requireRole("admin"), asyncHandler(async (_req, res) => {
      await ensurePaymentLedger();
      const sessions = await this.dependencies.stripe.checkout.sessions.list({ limit: 100 });
      const payments = await Promise.all(sessions.data.filter(s => s.payment_status === "paid").map(async session => {
        const ledger = await getPaymentNoticeState(session.id);
        let resolved: Awaited<ReturnType<BillingPayments["resolve"]>> | undefined;
        let reason: string | null = null;
        let failedPackage: string | null = null;
        try { resolved = await this.resolve(session, true); } catch (err) { reason = reviewReason(err); failedPackage = failedPackageType(err); }
        const [claimed] = await db.select().from(processedCheckouts).where(eq(processedCheckouts.sessionId, session.id));
        const fulfilled = ledger?.fulfillment_status === "fulfilled" || !!claimed;
        let blocked = false;
        if (!fulfilled && resolved) {
          try { await this.validatePayment(session); }
          catch (err) { blocked = true; reason = err instanceof ApiError ? err.message : "Payment status lookup failed; refresh before recovery"; }
        }
        const packageType = resolved?.binding.packageType ?? ledger?.package_type ?? failedPackage ?? null;
        return {
          sessionId: session.id, userId: resolved?.user.id ?? ledger?.user_id ?? null,
          email: resolved?.user.email ?? session.customer_details?.email ?? session.customer_email,
          packageType, amountTotal: session.amount_total, currency: session.currency || "gbp",
          purchasedAt: new Date(session.created * 1000).toISOString(),
          fulfillmentStatus: fulfilled ? "fulfilled" : blocked ? "blocked" : resolved ? "ready" : "unmatched",
          credits: getCosCreditPackageGrant(packageType) ?? (packageType === "cos_check_single" ? 1 : null),
          reason, canLinkAccount: !fulfilled && !resolved && !!reason && LINKABLE_REASONS.has(reason),
          notificationStatus: ledger?.notification_status ?? "not_queued",
        };
      }));
      // The buyer's latest checks, so an admin can see what a customer did with a CoS purchase
      // and leave them a note, without leaving this table.
      const buyerIds = Array.from(new Set(payments.filter(p => p.fulfillmentStatus === "fulfilled" && p.userId && isCosPackage(p.packageType)).map(p => p.userId as string)));
      const checksByUser = new Map<string, { total: number; latest: Array<Record<string, unknown>> }>();
      if (buyerIds.length) {
        const rows = await db.execute(sql`
          SELECT * FROM (
            SELECT id, user_id, result, admin_status, review_state, customer_note, verified_at,
              row_number() OVER (PARTITION BY user_id ORDER BY verified_at DESC) AS rn,
              count(*) OVER (PARTITION BY user_id) AS total
            FROM verification_results
            WHERE deleted_at IS NULL AND user_id IN (${sql.join(buyerIds.map(id => sql`${id}`), sql`, `)})
          ) t WHERE rn <= 3 ORDER BY user_id, rn`);
        for (const r of rows.rows as Array<Record<string, any>>) {
          const entry = checksByUser.get(r.user_id) ?? { total: Number(r.total), latest: [] };
          entry.latest.push({
            id: Number(r.id), verifiedAt: new Date(r.verified_at).toISOString(), customerNote: r.customer_note ?? null,
            status: checkStatus(r.review_state, r.admin_status, r.result),
          });
          checksByUser.set(r.user_id, entry);
        }
      }
      const withChecks = payments.map(({ userId, ...p }) => ({
        ...p, checks: userId ? checksByUser.get(userId) ?? (buyerIds.includes(userId) ? { total: 0, latest: [] } : null) : null,
      }));
      const webhook = await this.webhookConfiguration();
      let stripePublicKeyConfigured = false;
      try { stripePublicKeyConfigured = !!selectStripePublishableKey(process.env.STRIPE_SECRET_KEY, [process.env.STRIPE_PUBLISHABLE_KEY, process.env.VITE_STRIPE_PUBLIC_KEY]); }
      catch { /* Do not expose either key. */ }
      success(res, { payments: withChecks, emailConfigured: await isEmailConfigured(), adminEmailConfigured: !!process.env.ADMIN_EMAIL,
        webhookConfigured: webhook.ready, stripePublicKeyConfigured });
    }));
    const sessionIdFrom = (body: unknown) => {
      const id = (body as { sessionId?: unknown })?.sessionId;
      if (typeof id !== "string" || !/^cs_(live|test)_[a-zA-Z0-9]+$/.test(id)) throw new ApiError(400, "Invalid checkout session ID");
      return id;
    };
    app.post("/api/admin/billing/recover", requireRole("admin"), asyncHandler(async (req: any, res) => {
      const session = await this.dependencies.stripe.checkout.sessions.retrieve(sessionIdFrom(req.body));
      // Optional: the administrator names the account that owns an unmatched payment.
      const rawEmail = (req.body as { email?: unknown })?.email;
      let adminUserId: string | undefined;
      if (rawEmail !== undefined && rawEmail !== null && rawEmail !== "") {
        const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
        if (!/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(email) || email.length > 320) throw new ApiError(400, "Enter a valid account email");
        const matches = await db.select().from(users).where(and(sql`lower(${users.email})=${email}`, isNull(users.deletedAt))).limit(2);
        if (matches.length === 0) throw new ApiError(404, "No active account uses that email");
        if (matches.length > 1) throw new ApiError(409, "More than one account uses that email; resolve the duplicate first");
        adminUserId = matches[0].id;
      }
      success(res, await this.process(session, true, req.user.id, undefined, adminUserId));
    }));
    app.post("/api/admin/billing/retry-notifications", requireRole("admin"), asyncHandler(async (req: any, res) => {
      await ensurePaymentLedger();
      const id = sessionIdFrom(req.body);
      const row = await getPaymentNoticeState(id);
      if (!row) {
        const [claimed] = await db.select().from(processedCheckouts).where(eq(processedCheckouts.sessionId, id));
        if (!claimed) throw new ApiError(409, "Purchased access must be fulfilled first");
        await this.process(await this.dependencies.stripe.checkout.sessions.retrieve(id), true, req.user.id);
      } else if (row.fulfillment_status !== "fulfilled") throw new ApiError(409, "Purchased access must be fulfilled first");
      await this.dispatchNotifications(id);
      success(res, { notificationStatus: (await getPaymentNoticeState(id))?.notification_status });
    }));
    app.post("/api/admin/billing/configure-webhook", requireRole("admin"), asyncHandler(async (_req, res) => {
      if (process.env.NODE_ENV !== "production") throw new ApiError(409, "Publish this repair before configuring the live webhook");
      const config = await this.webhookConfiguration();
      if (!config.endpoint) throw new ApiError(409, "No enabled live webhook matches the application URL; review Stripe webhook settings");
      if (!config.ready) await this.dependencies.stripe.webhookEndpoints.update(config.endpoint.id, {
        enabled_events: Array.from(new Set([...config.endpoint.enabled_events, ...config.required])) as Stripe.WebhookEndpointUpdateParams.EnabledEvent[],
      });
      success(res, { webhookConfigured: true });
    }));
    ensurePaymentLedger().catch(err => logger.error({ err }, "[Billing] Payment ledger initialization failed"));
  }
}
