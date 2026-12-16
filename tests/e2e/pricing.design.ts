import { test, expect, type Page } from "@playwright/test";
import { mockApi } from "./support/mobileAudit";
import { lowContrastText } from "./support/designFixtures";

// Design checks for /pricing. See home.design.ts for why this is not a .spec.ts file.
//
// Product rules these tests encode:
// Alert Pass is £4.99/month or £29.99/year and always auto-renews. Yearly is the only annual plan and the
// default view; Alert Pass Pro is monthly only. The older non-renewing annual passes are retired.
test.describe("pricing", () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page);
    await page.goto("/pricing");
    await expect(page.getByTestId("cadence-toggle-annual")).toHaveAttribute("aria-pressed", "true");
  });

  const comparisonTable = (page: Page) => page.getByRole("table", { name: /comparison of the plans/i });
  const rowText = async (page: Page, label: string) =>
    (await comparisonTable(page).getByRole("row", { name: new RegExp(label) }).innerText()).replace(/\s+/g, " ");

  test("annual view compares only the Yearly pass, with facts that match the card", async ({ page }) => {
    const table = comparisonTable(page);
    await expect(table.getByRole("columnheader", { name: "Alert Pass (Yearly)" })).toBeAttached();
    // The retired annual plans and the monthly plans must not appear in the annual comparison.
    await expect(table.getByRole("columnheader", { name: /Monthly/ })).toHaveCount(0);
    await expect(table.getByRole("columnheader", { name: /Pro/ })).toHaveCount(0);
    await expect(table.getByRole("columnheader", { name: /Annual/ })).toHaveCount(0);

    const companies = await rowText(page, "Companies you can watch");
    expect(companies).toMatch(/\b3\b/);
    expect(companies).not.toMatch(/\b5\b/);
    expect(await rowText(page, "Digest schedule")).toContain("Next-morning email and WhatsApp alert after the nightly register check");
    expect(await rowText(page, "Billing")).toContain("Renews yearly, cancel in Account");
  });

  test("the comparison table carries no prices, so a price appears once per plan card", async ({ page }) => {
    await expect(comparisonTable(page)).not.toContainText("£");
  });

  test("switching to monthly swaps the table and the small print", async ({ page }) => {
    const yearlyPrint = "Yearly Alert Pass renews each year.";
    await expect(page.getByText(yearlyPrint)).toBeVisible();
    await page.getByTestId("cadence-toggle-monthly").click();

    const table = comparisonTable(page);
    await expect(table.getByRole("columnheader", { name: "Alert Pass (Monthly)", exact: true })).toBeAttached();
    await expect(table.getByRole("columnheader", { name: "Alert Pass Pro (Monthly)", exact: true })).toBeAttached();
    await expect(table.getByRole("columnheader", { name: /Yearly/ })).toHaveCount(0);
    await expect(table.getByRole("columnheader", { name: /Annual/ })).toHaveCount(0);

    const companies = await rowText(page, "Companies you can watch");
    expect(companies).toMatch(/3.*5/);
    expect(await rowText(page, "Digest schedule")).toContain("Twice-daily digest at 07:00 and 19:00 UTC");
    const billing = await rowText(page, "Billing");
    expect(billing).toContain("Renews monthly, cancel in Account");
    expect(billing).not.toContain("yearly");

    await expect(page.getByText("Monthly subscriptions renew each month.")).toBeVisible();
    await expect(page.getByText(yearlyPrint)).toHaveCount(0);
  });

  test("the page has one h1 and its text is readable", async ({ page }) => {
    await expect(page.locator("main h1")).toHaveCount(1);
    expect(await lowContrastText(page, "main")).toEqual([]);
  });

  test("annual plan card keeps its checkout hook", async ({ page }) => {
    await expect(page.getByTestId("pricing-plan-cta")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Get Alert Pass (Yearly)", exact: true })).toBeVisible();
  });

  test("monthly plan cards keep their checkout hooks", async ({ page }) => {
    await page.getByTestId("cadence-toggle-monthly").click();
    await expect(page.getByTestId("pricing-plan-cta")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Get Alert Pass (Monthly)", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Get Alert Pass Pro (Monthly)", exact: true })).toBeVisible();
  });
});
