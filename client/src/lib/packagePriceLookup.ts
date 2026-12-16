export interface StripePrice {
  id: string;
  unit_amount: number | null;
  currency: string;
  recurring: { interval: string } | null;
}

export interface StripePackage {
  id: string;
  name: string;
  description: string | null;
  metadata: { packageType?: string };
  prices: StripePrice[];
}

export interface PackagesResponse {
  packages: StripePackage[];
}

/**
 * Finds the first Stripe price id for an internal packageType.
 *
 * Tolerates a response body with no `packages` array (e.g. `{ success: true, data: {} }`
 * unwraps to `{}`), so callers get `undefined` ("Coming soon") instead of a TypeError
 * that tips the page into the ErrorBoundary.
 */
export function findPriceId(
  data: PackagesResponse | undefined,
  packageType: string,
): string | undefined {
  const pkg = data?.packages?.find((p) => p?.metadata?.packageType === packageType);
  return pkg?.prices?.[0]?.id;
}
