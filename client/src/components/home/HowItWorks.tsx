import { Search, Bell, ShieldCheck } from "lucide-react";
import { Section } from "@/components/layout/Section";
import { buildHowItWorksSteps } from "@/lib/howItWorksCopy";

const STEP_ICONS = [Search, Bell, ShieldCheck] as const;

export default function HowItWorks() {
  const steps = buildHowItWorksSteps();

  return (
    <Section aria-labelledby="how-it-works-title" tone="muted">
      <h2 id="how-it-works-title" className="type-h2 max-w-2xl">
        The Home Office does not tell you when a sponsor loses its licence
      </h2>
      <p className="type-lead mt-4 max-w-2xl text-muted-foreground">
        A revoked licence can put the visas of its sponsored workers at risk. We watch the public register so you hear about a change when
        it appears there.
      </p>
      <div className="mt-12 grid gap-8 md:grid-cols-3">
        {steps.map((step, i) => {
          const Icon = STEP_ICONS[i] ?? ShieldCheck;
          return (
            <article key={step.title} className="theme-card flex flex-col p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="type-h3 mt-5 text-foreground">{step.title}</h3>
              <p className="type-body mt-3 text-muted-foreground">{step.body}</p>
            </article>
          );
        })}
      </div>
    </Section>
  );
}
