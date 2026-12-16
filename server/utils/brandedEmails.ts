/**
 * Branded transactional emails for purchases and CoS results.
 *
 * One layout (header band, hero block, body, button, footer) so every email
 * looks the same: a single 600px table with inline styles only, which is what
 * mail clients render reliably, and a 44px+ tap-target button for phones.
 * Every interpolated value goes through esc().
 */
import { esc } from "./emailTemplates";
import { getAppUrl } from "./appUrl";

/** Attribute-safe escape: esc() leaves quotes alone, which would let a value break out of href="...". */
function attr(s: string): string {
  return esc(s).replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

type Tone = "success" | "danger" | "info" | "neutral";

const TONES: Record<Tone, { band: string; hero: string; heroText: string }> = {
  success: { band: "#047857", hero: "#ecfdf5", heroText: "#047857" },
  danger: { band: "#b91c1c", hero: "#fef2f2", heroText: "#b91c1c" },
  info: { band: "#1d4ed8", hero: "#eff6ff", heroText: "#1d4ed8" },
  neutral: { band: "#334155", hero: "#f1f5f9", heroText: "#334155" },
};

export interface BrandedEmailInput {
  tone: Tone;
  preheader: string;
  title: string;
  /** Large label inside the tinted hero block, e.g. "Genuine". Optional. */
  hero?: string;
  /** Trusted, already-escaped HTML for the body. */
  bodyHtml: string;
  cta?: { label: string; url: string };
  footnote?: string;
}

export function renderBrandedEmail(input: BrandedEmailInput): string {
  const t = TONES[input.tone];
  const hero = input.hero
    ? `<tr><td style="padding:0 32px 8px 32px;"><div style="background:${t.hero};border-radius:12px;padding:20px 16px;text-align:center;font-size:30px;line-height:36px;font-weight:700;color:${t.heroText};">${esc(input.hero)}</div></td></tr>`
    : "";
  const cta = input.cta
    ? `<tr><td style="padding:8px 32px 8px 32px;text-align:center;"><a href="${attr(input.cta.url)}" style="display:inline-block;min-width:200px;box-sizing:border-box;background:${t.band};color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;line-height:20px;padding:14px 28px;border-radius:10px;">${esc(input.cta.label)}</a></td></tr>`
    : "";
  const footnote = input.footnote
    ? `<tr><td style="padding:16px 32px 0 32px;color:#64748b;font-size:12px;line-height:18px;text-align:center;">${esc(input.footnote)}</td></tr>`
    : "";

  return `<!doctype html><html><body style="margin:0;padding:0;background:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;">
<tr><td style="background:${t.band};padding:22px 32px;color:#ffffff;font-size:13px;letter-spacing:1px;font-weight:700;">CHECK BY AI</td></tr>
<tr><td style="padding:28px 32px 12px 32px;color:#0f172a;font-size:22px;line-height:28px;font-weight:700;">${esc(input.title)}</td></tr>
${hero}
<tr><td style="padding:12px 32px 16px 32px;color:#334155;font-size:15px;line-height:24px;">${input.bodyHtml}</td></tr>
${cta}
${footnote}
<tr><td style="padding:24px 32px 28px 32px;color:#94a3b8;font-size:12px;line-height:18px;text-align:center;">Questions? Email <a href="mailto:support@checkbyai.net" style="color:#94a3b8;">support@checkbyai.net</a> or visit <a href="${attr(getAppUrl())}" style="color:#94a3b8;">checkbyai.net</a></td></tr>
</table></td></tr></table></body></html>`;
}

function rows(items: Array<[string, string]>): string {
  const body = items
    .map(
      ([k, v]) =>
        `<tr><td style="padding:10px 0;color:#64748b;font-size:14px;border-bottom:1px solid #e2e8f0;">${esc(k)}</td><td style="padding:10px 0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #e2e8f0;">${esc(v)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 0 0;">${body}</table>`;
}

export interface PurchaseReceiptInput {
  planName: string;
  amountText?: string | null;
  creditsAdded?: number | null;
  creditBalance?: number | null;
  creditExpiryText?: string | null;
  includes: string[];
  invoiceUrl?: string | null;
  ctaUrl: string;
}

export function buildPurchaseReceiptEmail(input: PurchaseReceiptInput): { subject: string; html: string } {
  const lines: Array<[string, string]> = [["Plan", input.planName]];
  if (input.amountText) lines.push(["Amount paid", input.amountText]);
  if (input.creditsAdded) lines.push(["Checks added", String(input.creditsAdded)]);
  if (typeof input.creditBalance === "number") lines.push(["Checks available now", String(input.creditBalance)]);
  if (input.creditExpiryText) lines.push(["Credits expire at", input.creditExpiryText]);

  const includes = input.includes.length
    ? `<p style="margin:16px 0 4px 0;font-weight:600;color:#0f172a;">What you get</p><ul style="margin:0;padding-left:20px;">${input.includes.map((i) => `<li style="margin:4px 0;">${esc(i)}</li>`).join("")}</ul>`
    : "";
  const invoice = input.invoiceUrl
    ? `<p style="margin:16px 0 0 0;"><a href="${attr(input.invoiceUrl)}" style="color:#1d4ed8;">View your invoice or receipt</a></p>`
    : `<p style="margin:16px 0 0 0;color:#64748b;">A Stripe receipt is sent to this address separately.</p>`;

  return {
    subject: `Payment received: ${input.planName}`,
    html: renderBrandedEmail({
      tone: "success",
      preheader: `Payment received. Your ${input.planName} is ready to use.`,
      title: "Payment received. You are all set.",
      bodyHtml: `<p style="margin:0 0 8px 0;">Thank you. Your account has been updated and you can start straight away.</p>${rows(lines)}${includes}${invoice}`,
      cta: { label: "Start a check", url: input.ctaUrl },
    }),
  };
}

export interface AdminPendingReviewInput {
  verificationId: number;
  receiptId?: string | null;
  userEmail?: string | null;
  tier: string;
  reason: string;
  documentHash?: string | null;
  filename?: string | null;
}

export function buildAdminPendingReviewEmail(input: AdminPendingReviewInput): { subject: string; html: string } {
  const lines: Array<[string, string]> = [
    ["User", input.userEmail || "unknown"],
    ["Plan tier", input.tier],
    ["Why it is waiting", input.reason],
    ["File", input.filename || "unknown"],
    ["Receipt", input.receiptId || "n/a"],
    ["Document hash", (input.documentHash || "n/a").slice(0, 16)],
  ];
  return {
    subject: `Review needed: CoS check #${input.verificationId} (${input.reason})`,
    html: renderBrandedEmail({
      tone: "info",
      preheader: `A customer is waiting for a CoS result (${input.reason}).`,
      title: "A customer is waiting for your review",
      bodyHtml: `<p style="margin:0 0 8px 0;">This result was not clear enough to show automatically. Open it in the admin panel, check the full data, and mark it Genuine or Fake. The customer is emailed as soon as you decide.</p>${rows(lines)}`,
      cta: { label: "Open review queue", url: `${getAppUrl()}/admin?tab=cos-review&id=${input.verificationId}` },
    }),
  };
}

export interface ResultReadyInput {
  verdict: "genuine" | "fake";
  receiptId?: string | null;
  /** True when an admin changed a verdict the customer may already have seen. */
  isCorrection?: boolean;
  /** Admin note for the customer, shown in the email and in their account. */
  note?: string | null;
}

export function buildResultReadyEmail(input: ResultReadyInput): { subject: string; html: string } {
  const genuine = input.verdict === "genuine";
  const body = genuine
    ? "Our team reviewed your document and found no signs of tampering. This checks the file only: confirm your sponsor's licence and CoS reference on GOV.UK before relying on it."
    : "Our team reviewed your document and it failed critical checks. It appears to be fabricated or altered. Do not submit it to the Home Office. Scams are common and checking was the right move.";
  const correction = input.isCorrection
    ? `<p style="margin:0 0 12px 0;padding:12px;background:#fffbeb;border-radius:8px;color:#92400e;">Update: this replaces an earlier result. Please use this one.</p>`
    : "";
  const receipt = input.receiptId ? `<p style="margin:12px 0 0 0;color:#64748b;font-size:13px;">Receipt: ${esc(input.receiptId)}</p>` : "";
  const note = input.note?.trim()
    ? `<p style="margin:12px 0 0 0;padding:12px;background:#f1f5f9;border-radius:8px;"><strong>Note from our team:</strong><br>${esc(input.note.trim())}</p>`
    : "";
  const saved = `<p style="margin:12px 0 0 0;color:#64748b;font-size:13px;">This result is saved in your account. Sign in and open your history to see it again.</p>`;
  return {
    subject: input.isCorrection
      ? `Updated result: your document is ${genuine ? "genuine" : "fake"}`
      : `Your result is ready: ${genuine ? "Genuine" : "Fake"}`,
    html: renderBrandedEmail({
      tone: genuine ? "success" : "danger",
      preheader: `Your CoS check result: ${genuine ? "Genuine" : "Fake"}.`,
      title: input.isCorrection ? "Your result has been updated" : "Your result is ready",
      hero: genuine ? "Genuine" : "Fake",
      bodyHtml: `${correction}<p style="margin:0;">${esc(body)}</p>${note}${saved}${receipt}`,
      cta: { label: "See my result", url: `${getAppUrl()}/history` },
    }),
  };
}
