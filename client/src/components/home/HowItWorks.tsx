import { Section } from "@/components/layout/Section";
import { ALERT_TIMING_COPY } from "@shared/planTiers";

const STEPS = [
  {
    title: "Search the register",
    body: "Look up any UK employer for free. You see whether its licence is active, and its rating and route where the register lists them.",
  },
  {
    title: "Watch the ones that matter",
    body: "Sign in and add your employer, or a company you are considering. Annual passes cover one or five companies.",
  },
  {
    title: "Get a digest when something changes",
    body: `We compare the published register on weeknights at about 00:30 UTC. ${ALERT_TIMING_COPY.starter} on Alert Pass; ${ALERT_TIMING_COPY.pro.toLowerCase()} on Alert Pass Pro.`,
  },
] as const;

export default function HowItWorks() {
  return (
    <Section aria-labelledby="how-it-works-title" tone="muted">
      <h2 id="how-it-works-title" className="type-h2 max-w-2xl">
        The Home Office does not tell you when a sponsor loses its licence
      </h2>
      <p className="type-lead mt-4 max-w-2xl text-muted-foreground">
        A revoked licence can put the visas of its sponsored workers at risk. We watch the public register so you hear about a change when
        it appears there.
      </p>
      <ol className="mt-12 grid gap-10 md:grid-cols-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="border-t border-border-strong pt-5">
            <span className="type-caption text-muted-foreground">Step {i + 1}</span>
            <h3 className="type-h3 mt-2 text-foreground">{step.title}</h3>
            <p className="type-body mt-3 text-muted-foreground">{step.body}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}
