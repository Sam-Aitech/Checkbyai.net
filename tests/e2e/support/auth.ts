import { expect, type Page } from "@playwright/test";
import { issueE2EOtp } from "./db-seed";

export async function loginWithOtp(page: Page, email: string): Promise<void> {
  const code = await issueE2EOtp(email);
  const response = await page.request.post("/api/auth/email/verify-otp", {
    data: { email, code },
  });
  expect(response.ok()).toBeTruthy();
}

export async function logout(page: Page): Promise<void> {
  await page.request.post("/api/auth/logout");
}
