import { ALERT_TIMING_COPY, TIER_CONFIGS } from "@shared/planTiers";

export interface HowItWorksStep {
  title: string;
  body: string;
}

/** Lowercases the first character of a clause while keeping acronyms like UTC uppercase. */
export function lowercaseInitialPreservingAcronyms(phrase: string): string {
  const trimmed = phrase.trim();
  if (!trimmed) return "";
  return trimmed[0].toLowerCase() + trimmed.slice(1);
}

export function buildHowItWorksSteps(): readonly HowItWorksStep[] {
  const passLimit = TIER_CONFIGS.alert_pass.watchLimit;
  const proLimit = TIER_CONFIGS.pro.watchLimit;
  const passSchedule = lowercaseInitialPreservingAcronyms(ALERT_TIMING_COPY.alert_pass);
  const proSchedule = lowercaseInitialPreservingAcronyms(ALERT_TIMING_COPY.pro);

  return [
    {
      title: "Search the register",
      body: "Look up any UK employer for free. You see whether its licence is active, along with its rating and route where the register lists them.",
    },
    {
      title: "Watch the employers that matter",
      body: `Sign in and add your current sponsor, a backup offer, or a previous employer. Alert Pass covers up to ${passLimit} employers; Alert Pass Pro covers up to ${proLimit}.`,
    },
    {
      title: "Receive a digest when status changes",
      body: `We compare the published Home Office register on weeknights at about 00:30 UTC: ${passSchedule} on Alert Pass, or ${proSchedule} on Alert Pass Pro.`,
    },
  ];
}
