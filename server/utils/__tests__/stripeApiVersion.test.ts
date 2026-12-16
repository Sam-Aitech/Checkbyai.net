import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { STRIPE_API_VERSION } from "../stripeApiVersion";

// Guards the deliberate API version pin across stripe-node upgrades: the SDK's own default
// changes with every major, and the checkout code relies on the pinned version's behavior.
describe("Stripe API version pin", () => {
  it("sends the pinned Stripe-Version and the card-only param on Checkout Session create", async () => {
    let seen: { headers: Record<string, string>; body: string } | undefined;
    const fetchFn = async (_url: unknown, init: { headers: HeadersInit; body: unknown }) => {
      seen = { headers: Object.fromEntries(new Headers(init.headers)), body: String(init.body) };
      return new Response(JSON.stringify({ id: "cs_test_1", object: "checkout.session", url: null }), {
        status: 200,
        headers: { "content-type": "application/json", "request-id": "req_test" },
      });
    };
    const stripe = new Stripe("sk_test_dummy", {
      apiVersion: STRIPE_API_VERSION,
      httpClient: Stripe.createFetchHttpClient(fetchFn as unknown as typeof fetch),
      maxNetworkRetries: 0,
    });

    await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [{ price: "price_test", quantity: 1 }],
      success_url: "https://example.com/ok",
      cancel_url: "https://example.com/cancel",
    } as never);

    expect(seen?.headers["stripe-version"]).toBe("2025-11-17.clover");
    expect(decodeURIComponent(seen?.body ?? "")).toContain("payment_method_types[0]=card");
  });
});
