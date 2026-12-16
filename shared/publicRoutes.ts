/** Exact client routes only: unknown URLs must not become successful SPA responses. */
export const PUBLIC_RENDER_ROUTES = [
  "/", "/sponsor-monitor", "/pricing", "/cos-pricing", "/sponsors",
  "/sponsor-changes", "/technology", "/ai-guide", "/cos-guide",
  "/check-fake-cos", "/what-to-do-fake-cos", "/about", "/api-docs",
] as const;

const CLIENT_ROUTES = new Set<string>([
  ...PUBLIC_RENDER_ROUTES, "/login", "/dashboard", "/verify-cos", "/submit",
  "/history", "/checkout/success", "/alert-pass/checkout", "/watch/confirm", "/watch/unsubscribe", "/dashboard/sponsor", "/admin",
  "/pro-dashboard", "/pro-dashboard/monitor", "/pro-dashboard/jobs",
  "/pro-dashboard/alerts", "/pro-dashboard/history", "/pro-dashboard/support",
  "/pro-dashboard/account",
]);

export function isClientRoute(path: string): boolean {
  return CLIENT_ROUTES.has(path) ||
    /^\/admin\/[^/]+$/.test(path) ||
    /^\/receipt\/[^/]+$/.test(path) ||
    /^\/sponsor\/[1-9]\d*(?:\/[^/]+)?$/.test(path);
}

export const STATIC_GUIDES = [
  { path: "/guides/how-to-check-cos-genuine", label: "How to check a CoS", desc: "Assignment checks and technical-analysis limits" },
  { path: "/guides/cos-scams-red-flags", label: "CoS scam red flags", desc: "Recognise suspicious offers and payment requests" },
  { path: "/guides/employers-guide-fake-cos", label: "Fraud prevention for employers", desc: "Protect your organisation from impersonation" },
  { path: "/guides/what-to-do-fake-cos", label: "CoS fraud recovery checklist", desc: "Preserve evidence and seek regulated advice" },
] as const;
