export interface SponsorMonitorOutcome {
  success: boolean;
  error?: string;
}

/**
 * Only failed runs require an admin email. Routine successful runs remain in
 * the job history and do not generate completion mail.
 */
export async function sendSponsorMonitorOutcomeNotice(
  outcome: SponsorMonitorOutcome,
  sendFailureNotice: (message: string) => Promise<void>,
): Promise<boolean> {
  if (outcome.success) return false;
  await sendFailureNotice(outcome.error ?? "Sponsor Monitor failed without an error detail.");
  return true;
}
