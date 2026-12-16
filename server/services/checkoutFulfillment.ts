export type StripePaymentStatus = 'paid' | 'unpaid' | 'no_payment_required' | string | null | undefined;

export function selectStripePublishableKey(secretKey: string | undefined, candidates: (string | undefined)[]): string | undefined {
  const keys = candidates.filter((key): key is string => !!key);
  if (!keys.length) return undefined;
  const mode = /^(sk|rk)_live_/.test(secretKey ?? "") ? "live" : /^(sk|rk)_test_/.test(secretKey ?? "") ? "test" : null;
  const key = keys.find(k => mode ? k.startsWith(`pk_${mode}_`) : /^pk_(live|test)_/.test(k));
  if (!key) throw new Error("Stripe browser key does not match the backend payment mode");
  return key;
}

export function getInvoiceSubscriptionId(invoice: {
  subscription?: unknown;
  parent?: { subscription_details?: { subscription?: unknown } | null } | null;
}): string | null {
  const value = invoice.parent?.subscription_details?.subscription ?? invoice.subscription;
  return typeof value === "string" ? value : (value as { id?: string } | null)?.id ?? null;
}

export function getSubscriptionPlanTier(packageType: string | undefined): "alert_pass" | "starter" | "pro" | "unlimited" | null {
  if (packageType === "alert_pass_monthly" || packageType === "alert_pass_yearly") return "alert_pass";
  if (packageType === "notification_starter" || packageType === "alert_annual") return "starter";
  if (packageType === "notification_pro" || packageType === "alert_annual_pro") return "pro";
  if (packageType === "unlimited") return "unlimited";
  return null;
}

/**
 * The subscriptionStatus to store after Stripe confirms a paid subscription
 * invoice. A user marked 'past_due' by invoice.payment_failed gets their tier
 * back from the subscription's packageType; every other status is unchanged.
 * An unknown packageType leaves 'past_due' in place rather than guessing a tier.
 */
export function resolveStatusAfterPaidInvoice(
  currentStatus: string | null | undefined,
  packageType: string | undefined,
): string | null | undefined {
  if (currentStatus !== "past_due") return currentStatus;
  return getSubscriptionPlanTier(packageType) ?? currentStatus;
}

const COS_CREDIT_PACKAGE_GRANTS: Readonly<Record<string, number>> = Object.freeze({
  starter: 50,
  pro: 100,
});

/**
 * Returns the one-time CoS verification-credit grant for a package, or null
 * when the package is not one of the credit bundles.
 */
export function getCosCreditPackageGrant(packageType: string | null | undefined): number | null {
  if (!packageType) return null;
  return COS_CREDIT_PACKAGE_GRANTS[packageType] ?? null;
}

interface FulfillPaidCheckoutOptions<TTransaction> {
  paymentStatus: StripePaymentStatus;
  runInTransaction: (work: (tx: TTransaction) => Promise<boolean>) => Promise<boolean>;
  claim: (tx: TTransaction) => Promise<boolean>;
  grant: (tx: TTransaction) => Promise<void>;
}

/**
 * Runs a checkout entitlement grant exactly once.
 *
 * The claim and grant share one transaction so a failed grant also rolls back
 * its claim. A webhook delivery and success-page verification can therefore
 * race safely: only the first committed claim applies the entitlement.
 */
export async function fulfillPaidCheckoutOnce<TTransaction>({
  paymentStatus,
  runInTransaction,
  claim,
  grant,
}: FulfillPaidCheckoutOptions<TTransaction>): Promise<boolean> {
  if (paymentStatus !== 'paid') return false;

  return runInTransaction(async (tx) => {
    if (!(await claim(tx))) return false;
    await grant(tx);
    return true;
  });
}

interface SendOnceOptions {
  /** Returns true only for the single caller that wins the once-only marker. */
  claim: () => Promise<boolean>;
  /** Drops the marker so a later retry may send again. */
  release: () => Promise<void>;
  /** Returns true when the message was actually delivered. */
  send: () => Promise<boolean>;
}

/**
 * Runs a side effect (the customer receipt) at most once across racing code
 * paths, but lets it be retried when delivery failed: the marker is released
 * if `send` returns false or throws, so a webhook redelivery or the admin
 * backfill can try again instead of the failure being permanent.
 */
export async function sendOnce({ claim, release, send }: SendOnceOptions): Promise<"sent" | "skipped" | "failed"> {
  if (!(await claim())) return "skipped";
  try {
    if (await send()) return "sent";
  } catch {
    // fall through: treated the same as a failed delivery
  }
  await release().catch(() => undefined);
  return "failed";
}
