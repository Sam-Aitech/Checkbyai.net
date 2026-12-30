import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// The register changes once a night. A timer in an open tab keeps the database awake for nothing.
it.each([
  "client/src/components/HeroSection.tsx",
  "client/src/components/home/RecentChanges.tsx",
  "client/src/components/home/RegisterPulse.tsx",
  "client/src/hooks/useDailyDigest.ts",
  "client/src/pages/SponsorChanges.tsx",
  "client/src/pages/SponsorMonitor.tsx",
])("%s does not poll nightly data on a timer", (file) => {
  expect(readFileSync(join(import.meta.dirname, "..", "..", file), "utf8")).not.toContain("refetchInterval");
});
