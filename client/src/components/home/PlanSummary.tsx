import { Link } from "wouter";
import { Check } from "lucide-react";
import { Section } from "@/components/layout/Section";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ALERT_PLANS_ANNUAL, ALERT_PLANS_MONTHLY } from "@/lib/alertPlans";

// Display a balanced 3-tier comparison row (Free summary + Alert Pass Yearly + Alert Pass Pro Monthly)
// so visitors see the complete product ladder without an empty grid column.
const headline = (feature: string) => feature.split(" — ")[0];

const FREE_PLAN_FEATURES = [
  "Search any licensed UK sponsor",
  "View licence status, rating and route",
  "Optional weekly Friday email summary (1 employer)",
  "No account needed for register search",
] as const;

export default function PlanSummary() {
  const proPlan = ALERT_PLANS_MONTHLY.find((p) => p.packageType === "notification_pro");
  const featuredPaidPlans = [...ALERT_PLANS_ANNUAL, ...(proPlan ? [proPlan] : [])];

  return (
    <Section id="plans" aria-labelledby="plans-title" tone="muted">
      <div className="max-w-2xl">
        <h2 id="plans-title" className="type-h2">
          Searching is free. Alerts start at £29.99 a year.
        </h2>
        <p className="type-body mt-3 text-muted-foreground">
          Alert Pass auto-renews and you can cancel anytime in Account. A free weekly Friday summary is also available. Prefer to pay
          monthly (£4.99)? See the{" "}
          <Link href="/pricing" className="font-medium text-primary underline underline-offset-2">
            full plans
          </Link>
          .
        </p>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-3">
        <article className="flex flex-col rounded-lg border border-border bg-card p-6 sm:p-8">
          <div className="flex items-center justify-between gap-2">
            <h3 className="type-h3">Free Register Search</h3>
            <span className="st-soft st-soft-neutral">Free</span>
          </div>
          <p className="mt-4 flex items-baseline gap-1">
            <span className="type-h1 tabular-nums">£0</span>
            <span className="text-sm text-muted-foreground">/forever</span>
          </p>
          <p className="mt-3 text-sm text-muted-foreground">
            Check the published Home Office sponsor register and subscribe to a weekly Friday summary for one employer.
          </p>
          <ul className="mt-6 flex-1 space-y-3">
            {FREE_PLAN_FEATURES.map((feature) => (
              <li key={feature} className="flex items-start gap-3 text-sm text-foreground">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <span>{feature}</span>
              </li>
            ))}
          </ul>
          <Button asChild variant="outline" className="mt-8 w-full">
            <Link href="/sponsor-monitor">Set up free Friday watch</Link>
          </Button>
        </article>

        {featuredPaidPlans.map((plan) => {
          const isAnnualHighlight = plan.packageType === "alert_pass_yearly";
          const href = plan.packageType === "notification_pro" ? "/pricing?billing=monthly&plan=pro" : "/pricing?billing=annual";
          return (
            <article
              key={plan.packageType}
              className={cn(
                "flex flex-col rounded-lg border bg-card p-6 sm:p-8",
                isAnnualHighlight ? "border-primary shadow-md" : "border-border",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="type-h3">{plan.name}</h3>
                {isAnnualHighlight && <span className="st-soft st-soft-info">Best value</span>}
              </div>
              <p className="mt-4 flex items-baseline gap-1">
                <span className="type-h1 tabular-nums">{plan.price}</span>
                <span className="text-sm text-muted-foreground">{plan.period}</span>
              </p>
              <p className="mt-3 text-sm text-muted-foreground">{plan.description}</p>
              <ul className="mt-6 flex-1 space-y-3">
                {plan.features.slice(0, 5).map((feature) => (
                  <li key={feature} className="flex items-start gap-3 text-sm text-foreground">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                    <span>{headline(feature)}</span>
                  </li>
                ))}
              </ul>
              <Button asChild variant={isAnnualHighlight ? "default" : "outline"} className="mt-8 w-full">
                <Link href={href} aria-label={`Get ${plan.name}`}>
                  Get {plan.name}
                </Link>
              </Button>
            </article>
          );
        })}
      </div>

      <div id="job-alerts" className="mt-10 scroll-mt-20 border-t border-border pt-6 text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">Sponsored job alerts & CoS checks.</span> Alert Pass Pro also emails you new
        sponsored roles from companies on your watchlist and includes 5 Certificate of Sponsorship document checks per month. Listings are
        not a guarantee of sponsorship or visa eligibility.
      </div>
    </Section>
  );
}
