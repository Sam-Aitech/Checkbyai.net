import { ReplitConnectors } from "@replit/connectors-sdk";
import { logger } from "./logger";
import { sendBrevoBackup, type Mail } from "./brevoBackup";

const connectors = new ReplitConnectors();
let providerCheck: { until: number; available: boolean } | undefined;

export async function isEmailConfigured(): Promise<boolean> {
  // Sending-only credentials need not have permission to list domains.
  if (process.env.RESEND_API_KEY) return true;
  if (providerCheck && providerCheck.until > Date.now()) return providerCheck.available;
  try {
    const response = await connectors.proxy("resend", "/domains", { method: "GET" });
    const body = await response.json() as { data?: { name: string; status: string }[] };
    let available = response.ok && !!body.data?.some(d => d.name === "checkbyai.net" && d.status === "verified");
    if (!available) {
      available = !!process.env.BREVO_API_KEY;
      if (!available) {
        const backup = await connectors.proxy("brevo", "/account", { method: "GET" });
        available = backup.ok;
      }
    }
    providerCheck = { until: Date.now() + 60_000, available };
    return available;
  } catch {
    providerCheck = { until: Date.now() + 60_000, available: false };
    logger.warn("[Email] Resend connection or verified sending domain is unavailable");
    return false;
  }
}
export async function sendEmailRequest(payload: unknown, idempotencyKey?: string): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  return sendResendRequest("/emails", { method: "POST", headers, body: JSON.stringify(payload) });
}

/** Resend stays primary. Its explicit quota or credential/connection rejection uses Brevo.
 * Never fail over on an ambiguous timeout, where Resend might have accepted mail.
 */
export async function sendResendRequest(path: "/emails" | "/emails/batch", options: RequestInit): Promise<Response> {
  const headers = new Headers(options.headers);
  headers.delete("Authorization");
  const parsed = JSON.parse(String(options.body)) as Mail | Mail[] | { emails: Mail[] };
  const batch = path === "/emails/batch";
  // Resend's batch endpoint takes an array, not an {emails: ...} envelope.
  const mails: Mail[] = batch
    ? (Array.isArray(parsed) ? parsed : (parsed as { emails: Mail[] }).emails)
    : [parsed as Mail];
  const body = JSON.stringify(batch ? mails : mails[0]);
  let response: Response;
  if (process.env.RESEND_API_KEY) {
    headers.set("Authorization", `Bearer ${process.env.RESEND_API_KEY}`);
    response = await fetch(`https://api.resend.com${path}`, { method: "POST", headers, body, signal: AbortSignal.timeout(20_000) });
  } else {
    response = await connectors.proxy("resend", path, {
      method: "POST", headers: Object.fromEntries(headers), body,
    });
  }
  if (![401, 403, 404, 429].includes(response.status)) return response;
  logger.warn({ status: response.status }, "[Email] Resend explicitly unavailable; attempting Brevo backup");
  return sendBrevoBackup(mails, batch, headers.get("Idempotency-Key") ?? undefined);
}
