// Five funnel events for the free-watch → Alert Pass funnel, sent through one failure-safe
// helper. Analytics must never break the page, so every call is wrapped in try/catch.
// Names are snake_case and under 50 characters; properties carry no personal data.

export type FunnelEvent =
  | "watch_form_shown"
  | "free_watch_submitted"
  | "free_watch_confirmed"
  | "upgrade_clicked"
  | "alert_pass_checkout_completed";

export type FunnelLocation =
  | "sponsor_page"
  | "confirmation_screen"
  | "weekly_email"
  | "limit_prompt"
  | "pricing_page";

export type BillingCycle = "monthly" | "yearly";

export interface FunnelProps {
  location?: FunnelLocation;
  billing_cycle?: BillingCycle;
}

interface UmamiWindow { umami?: { track?: (name: string, data?: Record<string, string>) => void } }

const LOCATIONS: readonly string[] = ["sponsor_page", "confirmation_screen", "weekly_email", "limit_prompt", "pricing_page"];

export function isFunnelLocation(value: string | null | undefined): value is FunnelLocation {
  return !!value && LOCATIONS.includes(value);
}

export function trackFunnel(event: FunnelEvent, props: FunnelProps = {}): void {
  try {
    if (typeof window === "undefined") return;
    const data: Record<string, string> = {};
    if (props.location) data.location = props.location;
    if (props.billing_cycle) data.billing_cycle = props.billing_cycle;
    (window as unknown as UmamiWindow).umami?.track?.(event, data);
  } catch {
    // Never let analytics break the page.
  }
}
