import { expect, test } from "@playwright/test";

test("API code copy buttons have accessible names and reflect successful copying", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => undefined },
    });
  });
  await page.goto("/api-docs");
  const buttons = page.getByRole("button", { name: "Copy code", exact: true });
  const button = buttons.first();
  await expect(button).toBeVisible();
  expect(await buttons.count()).toBeGreaterThan(0);
  await expect(button.locator("svg")).toHaveAttribute("aria-hidden", "true");
  await button.click();
  await expect(page.getByRole("button", { name: "Code copied", exact: true })).toBeVisible();
  await expect(button).toHaveAccessibleName("Copy code", { timeout: 5000 });
});

test("failed clipboard writes do not announce successful copying", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => { throw new Error("Clipboard denied"); } },
    });
  });
  await page.goto("/api-docs");
  const button = page.getByRole("button", { name: "Copy code", exact: true }).first();
  const failure = page.waitForEvent("console", {
    predicate: (message) => message.type() === "error" && message.text().includes("Failed to copy code:"),
  });
  await button.click();
  await failure;
  await expect(button).toHaveAccessibleName("Copy code");
  await expect(page.getByRole("button", { name: "Code copied", exact: true })).toHaveCount(0);
});
