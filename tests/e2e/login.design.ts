import { test, expect } from "@playwright/test";
import { mockApi } from "./support/mobileAudit";
import { lowContrastText } from "./support/designFixtures";

// Design checks for /login. See home.design.ts for why this is not a .spec.ts file.
test.describe("login", () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page);
  });

  test("has one h1 that says what the page is for", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator("main h1")).toHaveCount(1);
    await expect(page.locator("main h1")).toHaveText("Sign in to CheckByAI");
  });

  test("terms and privacy are real links to the documents", async ({ page }) => {
    await page.goto("/login");
    // Scoped to <main>: the site footer also links to these documents and must not satisfy this.
    const terms = page.locator("main").getByRole("link", { name: "Terms of Service" });
    const privacy = page.locator("main").getByRole("link", { name: "Privacy Policy" });
    await expect(terms).toHaveAttribute("href", "/terms.html");
    await expect(privacy).toHaveAttribute("href", "/privacy.html");
  });

  test("a failed send shows an inline alert next to the form, and keeps what was typed", async ({ page }) => {
    await page.route("**/api/auth/email/send-otp", (route) =>
      route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ success: false, message: "Too many attempts. Try again in a few minutes." }) }),
    );
    await page.goto("/login");
    await page.getByTestId("input-email").fill("person@example.com");
    await page.getByTestId("button-send-otp").click();
    const alert = page.locator("form [role='alert'], main [role='alert']").filter({ hasText: /too many attempts/i });
    await expect(alert).toBeVisible();
    await expect(page.getByTestId("input-email")).toHaveValue("person@example.com");
  });

  test("the code step has visible keyboard focus on its secondary actions", async ({ page }) => {
    await page.route("**/api/auth/email/send-otp", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { sent: true } }) }),
    );
    await page.goto("/login");
    await page.getByTestId("input-email").fill("person@example.com");
    await page.getByTestId("button-send-otp").click();
    const change = page.getByTestId("button-back-to-email");
    await expect(change).toBeVisible();
    await change.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    // The browser's default outline does not count: the control must draw the site's own ring.
    const ring = await change.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ring, "Change email has no explicit focus ring").not.toBe("none");
  });

  test("text on the page is readable", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByTestId("button-send-otp")).toBeVisible();
    expect(await lowContrastText(page, "main")).toEqual([]);
  });
});
