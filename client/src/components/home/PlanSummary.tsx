import { Link } from "wouter";
import { Check } from "lucide-react";
import { Section } from "@/components/layout/Section";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ALERT_PLANS_ANNUAL } from "@/lib/alertPlans";

// The two annual passes, read from the same data as /pricing. Marketing tails after the em dash
// are dropped here to keep the cards short; /pricing shows them in full.
const headline = (feature: string) => feature.split(" — ")[0];

export default function PlanSummary() {
  return (
    <Section id="plans" aria-labelledby="plans-title" tone="muted">
      <h2 id="plans-title" className="type-h2">
        Searching is free. Alerts start at £29.99 a year.
      </h2>
      <p className="type-body mt-3 max-w-2xl text-muted-foreground">
        Alert Pass auto-renews and you can cancel anytime. A free weekly Friday summary is also available. Prefer to pay monthly (£4.99)? See the <Link href="/pricing" className="font-medium text-primary underline underline-offset-2">full plans</Link>.
      </p>

      <div className="mt-10 grid gap-6 md:grid-cols-1 max-w-xl">
        {ALERT_PLANS_ANNUAL.map((plan) => (
          <article key={plan.packageType} className={cn("flex flex-col rounded-lg border bg-card p-6 sm:p-8", plan.popular ? "border-primary" : "border-border")}>
            <h3 className="type-h3">{plan.name}</h3>
            <p className="mt-4 flex items-baseline gap-1">
              <span className="type-h1 tabular-nums">{plan.price}</span>
              <span className="text-sm text-muted-foreground">{plan.period}</span>
            </p>
            <p className="mt-3 text-sm text-muted-foreground">{plan.description}</p>
            <ul className="mt-6 flex-1 space-y-3">
              {plan.features.slice(0, 4).map((feature) => (
                <li key={feature} className="flex items-start gap-3 text-sm text-foreground">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                  <span>{headline(feature)}</span>
                </li>
              ))}
            </ul>
            <Button asChild variant={plan.popular ? "default" : "outline"} className="mt-8 w-full">
              <Link href="/pricing" aria-label={`Get ${plan.name}`}>
                Get {plan.name}
              </Link>
            </Button>
          </article>
        ))}
      </div>

      <div id="job-alerts" className="mt-10 scroll-mt-20 border-t border-border pt-6 text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">Sponsored job alerts.</span> Alert Pass Pro can also email you new sponsored roles
        from companies on your watchlist. Listings are not a guarantee of sponsorship or visa eligibility.
      </div>
    </Section>
  );
}
