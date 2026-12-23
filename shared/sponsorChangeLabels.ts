// Canonical human-readable labels, categories, and semantic tones for sponsor register changes
// and status values. Shared between the client UI (/sponsor-changes, feeds) and server SSR
// (server/ssr/renderPublicListings.ts) so raw database enums never leak to users or crawlers.

export type SponsorChangeTone = "danger" | "warning" | "success" | "info" | "neutral";
export type SponsorChangeCategory = "revoked" | "downgraded" | "upgraded" | "added" | "reinstated" | "route" | "other";

export interface SponsorChangeDescriptor {
  label: string;
  tone: SponsorChangeTone;
  category: SponsorChangeCategory;
}

const RAW_STATUS_LABELS: Readonly<Record<string, string>> = Object.freeze({
  ACTIVE: "Active",
  NEWLY_GRANTED: "Newly granted",
  GRACE_PERIOD: "Under review",
  REMOVED_REVOKED: "Licence revoked",
  REMOVED: "Removed",
  NOT_LISTED: "Removed from register",
  REINSTATED: "Reinstated",
  RESTORED: "Reinstated",
});

export function formatSponsorRegisterValue(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (RAW_STATUS_LABELS[upper]) return RAW_STATUS_LABELS[upper];
  return trimmed;
}

export function formatSponsorTransition(
  previousValue?: string | null,
  newValue?: string | null,
): string | null {
  const prev = formatSponsorRegisterValue(previousValue);
  const next = formatSponsorRegisterValue(newValue);
  if (prev && next) {
    if (prev === next) return next;
    return `${prev} → ${next}`;
  }
  if (next) return `Now: ${next}`;
  if (prev) return `Previously: ${prev}`;
  return null;
}

export function describeSponsorChangeType(
  changeType: string | null | undefined,
  previousValue?: string | null,
  newValue?: string | null,
): SponsorChangeDescriptor {
  const type = (changeType ?? "").trim().toUpperCase();
  const prev = (previousValue ?? "").trim().toUpperCase();
  const next = (newValue ?? "").trim().toUpperCase();

  // Reinstatement transition takes priority whenever a previously revoked/removed employer returns to ACTIVE.
  if (
    type === "REINSTATED" ||
    type === "RESTORED" ||
    ((prev === "REMOVED_REVOKED" || prev === "REMOVED" || prev === "NOT_LISTED") && next === "ACTIVE")
  ) {
    return { label: "Reinstated", tone: "success", category: "reinstated" };
  }

  switch (type) {
    case "REMOVED_REVOKED":
    case "REMOVED":
    case "NOT_LISTED":
      return { label: "Revoked", tone: "danger", category: "revoked" };
    case "GRACE_PERIOD":
      return { label: "Under review", tone: "warning", category: "downgraded" };
    case "DOWNGRADED":
      return { label: "Downgraded", tone: "warning", category: "downgraded" };
    case "UPGRADED":
      return { label: "Upgraded", tone: "success", category: "upgraded" };
    case "ADDED":
    case "NEWLY_GRANTED":
      return { label: "Newly granted", tone: "info", category: "added" };
    case "ROUTE_CHANGE":
    case "ROUTE_ADDED":
    case "ROUTE_REMOVED":
      return { label: "Route changed", tone: "neutral", category: "route" };
    default: {
      if (next === "REMOVED_REVOKED" || next === "REMOVED" || next === "NOT_LISTED") {
        return { label: "Revoked", tone: "danger", category: "revoked" };
      }
      if (next === "GRACE_PERIOD") {
        return { label: "Under review", tone: "warning", category: "downgraded" };
      }
      if (next === "NEWLY_GRANTED") {
        return { label: "Newly granted", tone: "info", category: "added" };
      }
      // Fail-safe neutral descriptor: never mislabel an unknown change as "Added".
      return { label: "Updated", tone: "neutral", category: "other" };
    }
  }
}
