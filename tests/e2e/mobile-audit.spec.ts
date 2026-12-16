import { test, expect } from "@playwright/test";
import {
  FREE_USER,
  MOBILE_VIEWPORTS,
  PRO_USER,
  VERDICTS,
  fieldsPastViewport,
  fieldsUnder16px,
  horizontalOverflow,
  luminanceBelowNav,
  mockApi,
  placeholderWidth,
  sizesOf,
  standaloneControlsUnder,
} from "./support/mobileAudit";

// Mobile layout audit. The API is mocked, so these tests check what the page
// does on a phone, not what the backend returns. Each check guards a defect the
// audit found: iOS focus-zoom on fields under 16px, tap targets under 44px,
// sideways scroll, and clipped text.

const PUBLIC_ROUTES = ["/", "/sponsor-monitor", "/sponsors", "/pricing", "/cos-pricing", "/check-fake-cos", "/login", "/sponsor-changes"];
const MIN_TAP_TARGET = 44;

for (const viewport of MOBILE_VIEWPORTS) {
  test.describe(`phone ${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    for (const route of PUBLIC_ROUTES) {
      test(`${route}: no sideways scroll, no field under 16px`, async ({ page }) => {
        await mockApi(page);
        await page.goto(route);
        await page.waitForLoadState("load");
        await page.waitForTimeout(1500);

        expect(await horizontalOverflow(page), "page scrolls sideways").toBeLessThanOrEqual(0);
        expect(await fieldsUnder16px(page), "fields that trigger iOS zoom").toEqual([]);
        expect(await fieldsPastViewport(page), "fields past the right edge").toEqual([]);
      });
    }

    test("home: no light strip between the nav and the dark hero", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      await page.waitForLoadState("load");

      // The hero is lazy-loaded, and until it paints the page background shows below the nav. Wait
      // for it (a missing nav counts as not ready) instead of sampling after a fixed delay, which
      // failed whenever the app took longer than that to render.
      await expect
        .poll(
          async () => {
            const sample = await luminanceBelowNav(page);
            return sample < 0 ? Number.POSITIVE_INFINITY : sample;
          },
          { message: "hero never painted a dark background below the nav", timeout: 15_000 },
        )
        .toBeLessThan(0.35);
      // Give a late banner or data-driven slot time to appear, then check the settled page.
      await page.waitForTimeout(500);

      // With no revocation data the banner slot is empty; it must still match the hero.
      const luminance = await luminanceBelowNav(page);
      expect(luminance, "no background found below the nav").toBeGreaterThanOrEqual(0);
      expect(luminance, "background just below the nav is light").toBeLessThan(0.35);
    });

    // The first-time COS buyer journey: pricing, both gates, sign-in and the payment confirmation.
    const BUYER_JOURNEY = [
      { name: "pricing (visitor)", route: "/cos-pricing", user: null },
      { name: "pricing (signed in)", route: "/cos-pricing", user: FREE_USER },
      { name: "sign-in gate", route: "/dashboard", user: null },
      { name: "no-credits gate", route: "/dashboard", user: { ...FREE_USER, credits: 0 } },
      { name: "login", route: "/login", user: null },
      { name: "payment confirmation", route: "/checkout/success?session_id=cs_test_1", user: FREE_USER },
    ];
    for (const step of BUYER_JOURNEY) {
      test(`buyer journey, ${step.name}: standalone links and buttons are at least ${MIN_TAP_TARGET}px tall`, async ({ page }) => {
        await mockApi(page, { user: step.user });
        await page.goto(step.route);
        await page.waitForLoadState("load");
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await page.waitForTimeout(1500);

        expect(await horizontalOverflow(page), "page scrolls sideways").toBeLessThanOrEqual(0);
        // Links inside a sentence are exempt; every standalone control must be thumb-sized.
        expect(await standaloneControlsUnder(page, MIN_TAP_TARGET), "controls too small to tap").toEqual([]);
      });
    }

    test("footer links are at least 44px tall", async ({ page }) => {
      await mockApi(page);
      await page.goto("/pricing");
      await page.waitForLoadState("load");

      // The page and footer are lazy-loaded; wait for them before measuring.
      await expect(page.locator("footer li a").first()).toBeVisible();
      const columnLinks = await sizesOf(page.locator("footer li a"));
      expect(columnLinks.length).toBeGreaterThan(0);
      for (const link of columnLinks) {
        expect(link.height, `footer link "${link.label}"`).toBeGreaterThanOrEqual(MIN_TAP_TARGET);
      }

      const youtube = await sizesOf(page.locator('footer a[aria-label="Visit our YouTube channel"]'));
      expect(youtube).toHaveLength(1);
      expect(youtube[0].height, "YouTube link").toBeGreaterThanOrEqual(MIN_TAP_TARGET);
    });

    test("sponsor register: A-Z filter buttons are at least 36px", async ({ page }) => {
      await mockApi(page);
      await page.goto("/sponsors");
      await page.waitForLoadState("load");

      const letters = page.locator('[aria-label^="Filter by organisations starting with"]');
      await expect(letters.first()).toBeVisible();
      const buttons = await sizesOf(letters);
      expect(buttons).toHaveLength(26);
      for (const button of buttons) {
        expect(Math.min(button.width, button.height), button.label).toBeGreaterThanOrEqual(36);
      }
    });

    test("sponsor monitor: phone and OTP fields are 16px and fit", async ({ page }) => {
      await mockApi(page, { user: PRO_USER });
      await page.goto("/sponsor-monitor");
      await page.waitForLoadState("load");

      const phone = page.locator("#whatsapp-phone");
      await phone.scrollIntoViewIfNeeded();
      await phone.fill("+447700900000");
      await page.getByRole("button", { name: /^Verify$/ }).first().click();

      const otp = page.locator("#whatsapp-otp");
      await expect(otp).toBeVisible();

      expect(await fieldsUnder16px(page), "fields that trigger iOS zoom").toEqual([]);
      expect(await fieldsPastViewport(page), "fields past the right edge").toEqual([]);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      // At 16px a long placeholder gets cut off inside the narrow code field.
      const { needed, available } = await placeholderWidth(otp);
      expect(needed, `OTP placeholder needs ${needed}px, field has ${available}px`).toBeLessThanOrEqual(available);
    });

    test("hero search: 16px and placeholder fits beside the Search button", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      await page.waitForLoadState("load");

      const search = page.locator("#hero-sponsor-search");
      await expect(search).toBeVisible();
      expect(await fieldsUnder16px(page)).toEqual([]);

      const { needed, available } = await placeholderWidth(search);
      // The Search button overlays the right 7rem of the field (pr-28).
      expect(needed, `placeholder needs ${needed}px, field has ${available}px`).toBeLessThanOrEqual(available);
    });

    test("pricing checkout: email capture fields are 16px and fit", async ({ page }) => {
      await mockApi(page);
      await page.goto("/pricing");
      await page.waitForLoadState("load");

      const buy = page.locator('button[aria-label^="Get "]').first();
      await buy.scrollIntoViewIfNeeded();
      await buy.click();

      const email = page.locator('input[type="email"]').first();
      await expect(email).toBeVisible();
      expect(await fieldsUnder16px(page)).toEqual([]);
      expect(await fieldsPastViewport(page)).toEqual([]);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });

    test("pricing checkout: code step fields are 16px and fit", async ({ page }) => {
      await mockApi(page);
      await page.goto("/pricing");
      await page.waitForLoadState("load");
      // A configured CAPTCHA blocks the send-code step in an automated browser.
      test.skip((await page.locator("iframe[src*='turnstile'], .cf-turnstile").count()) > 0, "CAPTCHA is enabled on this deployment");

      const buy = page.locator('button[aria-label^="Get "]').first();
      await buy.scrollIntoViewIfNeeded();
      await buy.click();
      await page.locator('input[type="email"]').first().fill("buyer@example.com");
      await page.getByRole("button", { name: /send|continue|verify|code/i }).first().click();
      await page.waitForTimeout(1000);

      expect(await fieldsUnder16px(page)).toEqual([]);
      expect(await fieldsPastViewport(page)).toEqual([]);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });

    for (const verdict of Object.keys(VERDICTS) as (keyof typeof VERDICTS)[]) {
      test(`CoS upload: ${verdict} result fits the screen`, async ({ page }) => {
        await mockApi(page, { user: FREE_USER, verdict });
        await page.goto("/dashboard");
        await page.getByRole("button", { name: /Verify UK CoS Now/i }).first().click();
        await page.setInputFiles("#file-upload-simple", {
          name: "cos.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"),
        });
        await expect(page.locator('section[aria-live="polite"]')).toBeVisible();

        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        expect(await fieldsUnder16px(page)).toEqual([]);
      });
    }

    test("pro dashboard: account link is a 44px target", async ({ page }) => {
      await mockApi(page, { user: PRO_USER });
      await page.goto("/pro-dashboard/monitor");
      await page.waitForLoadState("load");

      await expect(page.locator('a[aria-label="Account"]')).toBeVisible();
      const account = await sizesOf(page.locator('a[aria-label="Account"]'));
      expect(account).toHaveLength(1);
      expect(Math.min(account[0].width, account[0].height)).toBeGreaterThanOrEqual(MIN_TAP_TARGET);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });

    test("pro dashboard alerts: phone fields are 16px", async ({ page }) => {
      await mockApi(page, { user: PRO_USER });
      await page.goto("/pro-dashboard/alerts");
      await page.waitForLoadState("load");
      await expect(page.locator('input[type="tel"]').first()).toBeVisible();

      expect(await fieldsUnder16px(page), "fields that trigger iOS zoom").toEqual([]);
      expect(await fieldsPastViewport(page)).toEqual([]);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}
