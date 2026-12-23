import type { Locator, Page } from "@playwright/test";

// Phone viewports the mobile audit runs at: a small Android and a mid-size iPhone.
export const MOBILE_VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
] as const;

export const PRO_USER = {
  id: "u1",
  email: "pro@example.com",
  role: "user",
  credits: 50,
  subscriptionStatus: "pro",
  authProvider: "email",
  emailVerified: true,
};
export const FREE_USER = { ...PRO_USER, email: "free@example.com", subscriptionStatus: "free" };

const NOTIFICATION_PREFS = {
  emailEnabled: true,
  email: "pro@example.com",
  whatsappEnabled: false,
  whatsappNumber: null,
  whatsappVerified: false,
  smsEnabled: false,
  smsNumber: null,
  smsVerified: false,
  webhookEnabled: false,
  webhookUrl: null,
};

const PACKAGE_TYPES = ["alert_pass_yearly", "alert_pass_monthly", "notification_pro", "notification_starter", "alert_annual", "alert_annual_pro"];

export const VERDICTS = {
  genuine: { status: "ready", verificationId: 1, receiptId: "CBA-AAAA1111-BBBB2222", verdict: "genuine", message: "No signs of tampering were found in this file.", needsMoreInfo: false, allChecksPassed: true },
  fake: { status: "ready", verificationId: 2, receiptId: "CBA-CCCC3333-DDDD4444", verdict: "fake", message: "This document failed critical checks.", needsMoreInfo: false },
  pending: { status: "pending", verificationId: 3, receiptId: "CBA-EEEE5555-FFFF6666", verdict: null, message: "Please wait. We are checking this with the company and other data.", needsMoreInfo: false },
} as const;

interface MockOptions {
  /** Logged-in user, or null/undefined for a logged-out visitor (401 on /api/auth/user). */
  user?: object | null;
  /** Verdict returned by POST /api/verify. */
  verdict?: keyof typeof VERDICTS;
}

/**
 * Mocks the API so the audit checks layout, not the backend. Only endpoints the
 * audited screens call are shaped; everything else gets an empty success envelope.
 */
export async function mockApi(page: Page, { user, verdict }: MockOptions = {}): Promise<void> {
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    switch (pathname) {
      case "/api/auth/user":
        return user ? json(user) : json({ message: "Unauthorized" }, 401);
      case "/api/notification-preferences":
        return json(NOTIFICATION_PREFS);
      case "/api/notifications/preferences":
        return json({ ...NOTIFICATION_PREFS, whatsappNumber: "+447700900000", smsNumber: "+447700900000" });
      case "/api/watches":
        return json(request.method() === "GET" ? [] : { success: true });
      case "/api/job-alert-preferences":
      case "/api/notifications/history":
      case "/api/support/tickets":
        return json([]);
      case "/api/my-verifications":
        return json([{ id: 1, receiptId: "CBA-AAAA1111-BBBB2222", verdict: "genuine", createdAt: "2026-10-01T10:00:00Z", fileName: "cos.pdf", status: "ready" }]);
      case "/api/sponsors/directory":
        return json({
          results: [
            { id: 1, fingerprint: "fp1", organisationName: "Acme Global Ltd", townCity: "London", county: null, typeRating: "A rating", route: "Skilled Worker", status: "ACTIVE", grantedAt: "2025-01-10", removedAt: null, firstSeen: "2025-01-10" },
            { id: 2, fingerprint: "fp2", organisationName: "Beta Care Homes Ltd", townCity: "Leeds", county: null, typeRating: "A rating", route: "Health and Care Worker", status: "ACTIVE", grantedAt: "2025-03-02", removedAt: null, firstSeen: "2025-03-02" },
          ],
          total: 2,
          page: 1,
          totalPages: 1,
          limit: 25,
          stats: { active: 124000, newlyGranted: 40, removedThisWeek: 7, gracePeriod: 3 },
        });
      case "/api/sponsor-changes":
        return json({ changes: [], totalCount: 0 });
      case "/api/push/subscriptions":
        return json({ subscriptions: [] });
      case "/api/credits":
        return json({ credits: 50 });
      case "/api/notification-preferences/verify-phone":
      case "/api/auth/email/send-otp":
        return json({ success: true });
      case "/api/packages":
        return json({
          success: true,
          data: {
            packages: PACKAGE_TYPES.map((packageType) => ({
              id: packageType,
              name: packageType,
              description: null,
              metadata: { packageType },
              prices: [{ id: `price_${packageType}`, unit_amount: 999, currency: "gbp", recurring: { interval: "year" } }],
            })),
          },
        });
      case "/api/verify":
        if (request.method() === "POST" && verdict) {
          const v = VERDICTS[verdict];
          return json({ success: true, data: { id: v.verificationId, receiptId: v.receiptId, documentHash: "abc", verification: v } });
        }
        return json({ success: true, data: {} });
      default:
        if (pathname.startsWith("/api/checkout/verify/")) {
          return json({ success: true, data: { success: true, packageType: "starter", credits: 50, subscriptionStatus: "free", amountTotal: 2499, currency: "gbp", customerEmail: "free@example.com", sessionId: "cs_test_1" } });
        }
        if (pathname.startsWith("/api/sponsors/search") || pathname.startsWith("/api/sponsors/free-search")) {
          return json({ results: [], data: [], total: 0 });
        }
        return json({ success: true, data: {} });
    }
  });
}

/** Pixels the page scrolls sideways beyond the viewport. Anything above 0 is a layout bug. */
export function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/**
 * Visible text fields whose font is under 16px. iOS Safari zooms the page when
 * such a field is focused and does not zoom back out.
 */
export function fieldsUnder16px(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=submit]):not([type=button]), select, textarea";
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden") continue;
      const size = Number.parseFloat(style.fontSize);
      if (size < 16) {
        const input = el as HTMLInputElement;
        found.push(`${el.tagName.toLowerCase()} "${el.id || input.placeholder || el.getAttribute("aria-label") || "?"}" ${size}px`);
      }
    }
    return found;
  });
}

/** Visible text fields that extend past the right edge of the viewport. */
export function fieldsPastViewport(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("input:not([type=hidden]), select, textarea")) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.right > viewportWidth + 1) found.push(`${el.id || el.tagName.toLowerCase()} right=${Math.round(rect.right)}`);
    }
    return found;
  });
}

/** Whether an input's placeholder fits inside the field without being cut off. */
export function placeholderWidth(field: Locator): Promise<{ needed: number; available: number }> {
  return field.evaluate((el) => {
    const input = el as HTMLInputElement;
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return { needed: 0, available: 1 };
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const spacing = Number.parseFloat(style.letterSpacing) || 0;
    const needed = context.measureText(input.placeholder).width + spacing * input.placeholder.length;
    // Measure from the border box. Newer Chromium reports an input's clientWidth as its content width
    // (padding already removed), so subtracting padding from clientWidth counts it twice.
    const available =
      input.getBoundingClientRect().width -
      Number.parseFloat(style.borderLeftWidth) - Number.parseFloat(style.borderRightWidth) -
      Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
    return { needed: Math.ceil(needed), available: Math.floor(available) };
  });
}

/** Rendered size of every element matching the locator that is visible. */
export async function sizesOf(locator: Locator): Promise<{ label: string; width: number; height: number }[]> {
  return locator.evaluateAll((elements) =>
    elements
      .map((el) => {
        const rect = el.getBoundingClientRect();
        const label = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
        return { label, width: Math.round(rect.width), height: Math.round(rect.height) };
      })
      .filter((size) => size.width > 0 && size.height > 0),
  );
}

/**
 * Relative luminance (0 dark, 1 light) of the first opaque background found
 * walking up from the point just below the sticky nav.
 */
export function luminanceBelowNav(page: Page): Promise<number> {
  return page.evaluate(() => {
    const nav = document.querySelector("nav");
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const isTopNav = Boolean(navRect && navRect.height > 0 && navRect.top >= 0 && navRect.bottom < window.innerHeight / 2);
    const x = document.documentElement.clientWidth / 2;
    const y = isTopNav ? navRect!.bottom + 8 : 8;
    let el: Element | null = document.elementFromPoint(x, y);
    while (el) {
      const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(getComputedStyle(el).backgroundColor);
      if (match && Number.parseFloat(match[4] ?? "1") > 0.5) {
        const [r, g, b] = [match[1], match[2], match[3]].map((c) => Number.parseInt(c, 10) / 255);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      el = el.parentElement;
    }
    return -1;
  });
}

/**
 * Visible links and buttons shorter than `min` px that are standalone controls. A link that sits
 * inside a sentence is exempt (WCAG 2.2 inline-target exception), as are visually hidden skip
 * links. Returns "label WxH" for each offender.
 */
export function standaloneControlsUnder(page: Page, min = 44): Promise<string[]> {
  return page.evaluate((minHeight) => {
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("a[href], button, [role=button]")) {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden" || style.display === "none") continue;
      if (rect.width <= 1 && rect.height <= 1) continue; // sr-only
      if (el.closest("[aria-hidden='true']")) continue;
      if (el.tagName === "A" && style.display === "inline") {
        const siblingText = Array.from(el.parentElement?.childNodes ?? []).some(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length > 0,
        );
        if (siblingText) continue;
      }
      if (rect.height < minHeight) {
        const label = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 36) || el.tagName.toLowerCase();
        found.push(`${label} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
      }
    }
    return found;
  }, min);
}
