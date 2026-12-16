// The four Alert Pass plans, in one place. Pricing, the home page and the FAQ read these so a
// price or schedule changes once. Icons are chosen by the page (this module stays pure).
import { ALERT_TIMING_COPY, ALERT_TIMING_SHORT } from "@shared/planTiers";

export interface AlertPlanData {
  name: string;
  price: string;
  period: string;
  description: string;
  packageType: "alert_pass_yearly" | "alert_pass_monthly" | "notification_pro";
  popular?: boolean;
  features: string[];
  notIncluded?: string[];
}

const PASS_FEATURES = [
  "Monitor up to 3 employers — cover your employer, a backup and a previous sponsor",
  "Email + WhatsApp alerts",
  "Alert the morning after our nightly register check — act before problems escalate",
  "Auto-renews; cancel anytime in Account",
];

export const ALERT_PLANS_ANNUAL: AlertPlanData[] = [
  {
    name: "Alert Pass (Yearly)",
    price: "£29.99",
    period: "/year",
    description: "Best value: up to 3 employers · next-morning email and WhatsApp alerts · auto-renews yearly. Save £29.89 a year compared with paying monthly.",
    packageType: "alert_pass_yearly",
    popular: true,
    features: PASS_FEATURES,
    notIncluded: ["SMS notifications", "CoS verification checks"],
  },
];

export const ALERT_PLANS_MONTHLY: AlertPlanData[] = [
  {
    name: "Alert Pass (Monthly)",
    price: "£4.99",
    period: "/month",
    description: "Up to 3 employers · next-morning email and WhatsApp alerts · auto-renews monthly. Yearly is £29.99.",
    packageType: "alert_pass_monthly",
    features: PASS_FEATURES,
    notIncluded: ["SMS notifications", "CoS verification checks"],
  },
  {
    name: "Alert Pass Pro (Monthly)",
    price: "£49.99",
    period: "/month",
    description: "Monthly subscription: up to 5 companies · auto-renews · twice-daily 07:00 & 19:00 UTC digest, plus 5 CoS checks/month.",
    packageType: "notification_pro",
    popular: true,
    features: [
      "Monitor up to 5 companies — protect main + backup employers",
      "Email + WhatsApp + SMS",
      "Twice-daily alerts (07:00 & 19:00 UTC) — fastest warning before visa impact",
      "90-day change history — prove timing for visa records",
      "5 CoS verification checks per month — catch fake documents early",
      "Priority support",
    ],
  },
];

/** What the /pricing comparison table shows per plan. Kept next to the plan text and tested against it. */
export interface AlertPlanFacts {
  companies: number;
  schedule: string;
  channels: string[];
  historyDays: number;
  jobAlerts: boolean;
  cosChecksPerMonth: number;
  billing: string;
}

const YEARLY_BILLING = "Renews yearly, cancel in Account";
const MONTHLY_BILLING = "Renews monthly, cancel in Account";

export const ALERT_PLAN_FACTS: Record<AlertPlanData["packageType"], AlertPlanFacts> = {
  alert_pass_yearly: { companies: 3, schedule: ALERT_TIMING_COPY.alert_pass, channels: ["Email", "WhatsApp"], historyDays: 0, jobAlerts: false, cosChecksPerMonth: 0, billing: YEARLY_BILLING },
  alert_pass_monthly: { companies: 3, schedule: ALERT_TIMING_COPY.alert_pass, channels: ["Email", "WhatsApp"], historyDays: 0, jobAlerts: false, cosChecksPerMonth: 0, billing: MONTHLY_BILLING },
  notification_pro: { companies: 5, schedule: ALERT_TIMING_COPY.pro, channels: ["Email", "WhatsApp", "SMS"], historyDays: 90, jobAlerts: true, cosChecksPerMonth: 5, billing: MONTHLY_BILLING },
};
