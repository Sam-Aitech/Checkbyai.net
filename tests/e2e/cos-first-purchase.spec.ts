import { expect, test, type Page } from "@playwright/test";
import { FREE_USER, mockApi } from "./support/mobileAudit";

// First-time buyer journey on a phone: a visitor picks a plan, signs in, and must land back on
// that plan, ready to pay. API mocked at the network edge; everything else is the real app
// (CosPricing, login page, safeRedirectPath).
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const COS_PACKAGE_TYPES = ["cos_check_single", "starter", "pro", "unlimited"];
const PLAN_NAME = {
  starter: /^Get CoS Credits — Starter/,
  pro: /^Get CoS Credits — Pro/,
};

async function setup(page: Page, { loggedIn }: { loggedIn: boolean }) {
  let signedIn = loggedIn;
  const checkoutBodies: unknown[] = [];
  await mockApi(page, { user: null });
  // Registered after mockApi, so these win; everything else falls through to it.
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    switch (pathname) {
      case "/api/auth/user":
        return signedIn ? json(FREE_USER) : json({ message: "Unauthorized" }, 401);
      case "/api/packages":
        return json({
          success: true,
          data: {
            packages: COS_PACKAGE_TYPES.map((packageType) => ({
              id: packageType,
              name: packageType,
              description: null,
              metadata: { packageType },
              prices: [{ id: `price_${packageType}`, unit_amount: 2499, currency: "gbp", recurring: null }],
            })),
          },
        });
      case "/api/auth/email/verify-otp":
        signedIn = true;
        return json({ success: true });
      case "/api/checkout/credits":
        checkoutBodies.push(request.postDataJSON());
        return json({ success: true, data: { url: "https://checkout.stripe.test/pay/cs_test_1", sessionId: "cs_test_1" } });
      default:
        return route.fallback();
    }
  });
  await page.route("https://checkout.stripe.test/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Stripe test checkout</h1>" }),
  );
  return { checkoutBodies };
}

const highlighted = (page: Page) => page.locator('[data-plan][aria-current="true"]');

test("visitor who picks Starter signs in and lands back on Starter, ready to pay", async ({ page }) => {
  const { checkoutBodies } = await setup(page, { loggedIn: false });
  await page.goto("/cos-pricing");

  await page.getByRole("button", { name: PLAN_NAME.starter }).click();
  await expect(page).toHaveURL(/\/login\?redirect=%2Fcos-pricing%3Fplan%3Dstarter/);

  await page.getByTestId("input-email").fill("free@example.com");
  await page.getByTestId("button-send-otp").click();
  // One digit per box.
  for (const [i, digit] of [..."123456"].entries()) await page.locator(`#otp-${i}`).fill(digit);
  await page.getByTestId("button-verify-otp").click();

  // Back on pricing (not the Sponsor Monitor product), with the chosen plan highlighted.
  await expect(page).toHaveURL(/\/cos-pricing\?plan=starter$/);
  await expect(highlighted(page)).toHaveCount(1);
  await expect(page.locator('[data-plan="starter"]')).toHaveAttribute("aria-current", "true");
  await expect(page.locator('[data-plan="starter"]')).toBeInViewport();

  // One more tap starts checkout for that exact plan. Nothing is charged automatically.
  expect(checkoutBodies).toEqual([]);
  await page.getByRole("button", { name: PLAN_NAME.starter }).click();
  await expect.poll(() => checkoutBodies.length).toBe(1);
  expect(checkoutBodies[0]).toMatchObject({ priceId: "price_starter", packageType: "starter" });
});

test("the 'log in' link in the banner also returns the visitor to pricing", async ({ page }) => {
  await setup(page, { loggedIn: false });
  await page.goto("/cos-pricing");
  await page.getByRole("button", { name: "log in" }).click();
  await expect(page).toHaveURL(/\/login\?redirect=%2Fcos-pricing$/);
});

test("a shared ?plan=pro link highlights Pro and scrolls it into view", async ({ page }) => {
  await setup(page, { loggedIn: true });
  await page.goto("/cos-pricing?plan=pro");
  await expect(page.locator('[data-plan="pro"]')).toHaveAttribute("aria-current", "true");
  await expect(page.locator('[data-plan="pro"]')).toBeInViewport();
  await expect(highlighted(page)).toHaveCount(1);
});

for (const bad of ["evil", "enterprise", "%3Cscript%3E", ""]) {
  test(`an invalid ?plan=${bad || "(empty)"} highlights nothing`, async ({ page }) => {
    await setup(page, { loggedIn: true });
    await page.goto(`/cos-pricing?plan=${bad}`);
    await expect(page.locator("[data-plan]").first()).toBeVisible();
    await expect(highlighted(page)).toHaveCount(0);
  });
}
