import type Stripe from "stripe";

/**
 * The Stripe API version every client in this repo is pinned to.
 *
 * stripe-node v23 types only allow its own default (2026-09-30.endive), so the pin needs a
 * cast. Moving to the new API version is a separate change that has to be tested in Stripe
 * test mode (checkout, subscriptions, webhooks); do not bump this as part of an SDK upgrade.
 */
export const STRIPE_API_VERSION = "2025-11-17.clover" as unknown as Stripe.LatestApiVersion;

/**
 * Checkout Session params as accepted by STRIPE_API_VERSION. The v23 types dropped
 * `payment_method_types` because the 2026-09-30 API removed it, but the pinned 2025-11-17 API
 * still takes it, and it keeps these sessions card-only.
 */
export type LegacyCheckoutSessionParams = Stripe.Checkout.SessionCreateParams & {
  payment_method_types?: string[];
};
