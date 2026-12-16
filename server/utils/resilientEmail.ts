/**
 * Resilient email sender with retry and admin alerting on repeated failures.
 *
 * Wraps Resend API calls with:
 *  - Up to 2 retries (exponential backoff: 1s, 3s)
 *  - Admin alert after all retries exhausted
 */

import { sendAdminAlert } from "./adminAlert";
import { logger } from "../utils/logger";
import { isEmailConfigured, sendEmailRequest } from "./emailTransport";

const MAX_RETRIES = 2;
const BACKOFF_MS = [1000, 3000]; // delays between retries
const EMAIL_FAILURE_ALERT_HTML = `
  <p>A message was not accepted by any configured email provider.</p>
  <p>Check the email provider connection, sending quota, and verified sender domain. The affected message may need to be requested or sent again after the provider issue is resolved.</p>
`;

interface EmailPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
}

export async function sendEmailReliably(
  payload: EmailPayload,
  context: string, // e.g. "[Subscription]" — used in logs & alerts
  idempotencyKey?: string,
): Promise<boolean> {
  if (!(await isEmailConfigured())) {
    logger.warn(`${context} Email provider unavailable — delivery deferred`);
    alertEmailDeliveryFailure(context);
    return false;
  }

  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await sendEmailRequest(payload, idempotencyKey);

      if (res.ok) return true;

      const body = await res.text();
      lastError = `${res.headers.get("X-Email-Provider") || "Resend"} API ${res.status}: ${body}`;
      logger.error({ err: lastError }, `${context} Attempt ${attempt + 1}/${MAX_RETRIES + 1} failed:`);
    } catch (err) {
      lastError = err;
      logger.error({ err: err }, `${context} Attempt ${attempt + 1}/${MAX_RETRIES + 1} threw:`);
    }

    // Wait before retrying (skip delay after last attempt)
    if (attempt < MAX_RETRIES) {
      await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
    }
  }

  // Do not send one admin email per customer/subject during a provider outage.
  // The category is stable and the incident email contains no recipient PII.
  logger.error({ err: lastError, context }, "[Email] All provider attempts exhausted");
  alertEmailDeliveryFailure(context);

  return false;
}

function alertEmailDeliveryFailure(context: string): void {
  const category = context.match(/^\[([^\]]+)\]/)?.[1] ?? "email";
  void sendAdminAlert(
    "ALERT: Email provider delivery failure",
    EMAIL_FAILURE_ALERT_HTML,
    undefined,
    { dedupeKey: `email-delivery-failure:${category.toLowerCase()}` },
  ).catch(() => {});
}
