import { describe, expect, it } from "vitest";
import { findPriceId } from "../../client/src/lib/packagePriceLookup";

// /api/packages can answer with a body that has no `packages` array (e.g. `{ success: true, data: {} }`
// unwraps to `{}`). The lookup must return undefined then, so /pricing and /cos-pricing show their
// "Coming soon" state instead of throwing into the ErrorBoundary.

const pkg = (packageType: string | undefined, priceIds: string[]) => ({
  id: `prod_${packageType ?? "none"}`,
  name: "Pkg",
  description: null,
  metadata: { packageType },
  prices: priceIds.map((id) => ({ id, unit_amount: 100, currency: "usd", recurring: null })),
});

describe("findPriceId", () => {
  it("returns undefined when data is undefined (query not resolved)", () => {
    expect(findPriceId(undefined, "starter")).toBeUndefined();
  });

  it("returns undefined when the response body has no packages array", () => {
    expect(findPriceId({} as never, "starter")).toBeUndefined();
  });

  it("returns undefined when packages is null", () => {
    expect(findPriceId({ packages: null } as never, "starter")).toBeUndefined();
  });

  it("returns undefined for an empty packages array", () => {
    expect(findPriceId({ packages: [] }, "starter")).toBeUndefined();
  });

  it("returns undefined when no package matches the type", () => {
    expect(findPriceId({ packages: [pkg("other", ["price_x"])] }, "starter")).toBeUndefined();
  });

  it("returns the first price id of the matching package", () => {
    const data = { packages: [pkg("other", ["price_x"]), pkg("starter", ["price_a", "price_b"])] };
    expect(findPriceId(data, "starter")).toBe("price_a");
  });

  it("returns undefined when the matching package has no prices", () => {
    expect(findPriceId({ packages: [pkg("starter", [])] }, "starter")).toBeUndefined();
  });

  it("tolerates a matching package whose prices array is missing", () => {
    const broken = { ...pkg("starter", []), prices: undefined } as never;
    expect(findPriceId({ packages: [broken] }, "starter")).toBeUndefined();
  });

  it("tolerates packages with missing metadata", () => {
    const noMeta = { id: "p", name: "n", description: null, prices: [] } as never;
    expect(findPriceId({ packages: [noMeta, pkg("starter", ["price_a"])] }, "starter")).toBe("price_a");
  });
});
