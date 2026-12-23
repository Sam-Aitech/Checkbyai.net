import { describe, expect, it } from "vitest";
import {
  describeSponsorChangeType,
  formatSponsorRegisterValue,
  formatSponsorTransition,
} from "@shared/sponsorChangeLabels";
import {
  formatActiveSponsorsCount,
  heroSearchReducer,
  initialHeroSearchState,
} from "../../client/src/lib/heroSearchState";
import {
  formatGroupedRevocationMeta,
  groupRecentRevocations,
} from "../../client/src/lib/recentRevocations";
import {
  buildHowItWorksSteps,
  lowercaseInitialPreservingAcronyms,
} from "../../client/src/lib/howItWorksCopy";

describe("shared sponsor change labels (P0 /sponsor-changes bug)", () => {
  it("maps REMOVED_REVOKED to Crimson Revoked, never falling back to Added", () => {
    const info = describeSponsorChangeType("REMOVED_REVOKED", "GRACE_PERIOD", "REMOVED_REVOKED");
    expect(info.label).toBe("Revoked");
    expect(info.tone).toBe("danger");
    expect(info.category).toBe("revoked");
  });

  it("maps reinstatement transitions cleanly", () => {
    const explicit = describeSponsorChangeType("REINSTATED", "REMOVED_REVOKED", "ACTIVE");
    expect(explicit).toEqual({ label: "Reinstated", tone: "success", category: "reinstated" });

    const inferred = describeSponsorChangeType("STATUS_CHANGE", "REMOVED_REVOKED", "ACTIVE");
    expect(inferred).toEqual({ label: "Reinstated", tone: "success", category: "reinstated" });
  });

  it("never falls back to Added on unknown change types", () => {
    const unknown = describeSponsorChangeType("UNEXPECTED_FUTURE_ENUM", null, null);
    expect(unknown.label).not.toBe("Added");
    expect(unknown.tone).toBe("neutral");
  });

  it("formats raw database status enums into plain English while keeping rating labels", () => {
    expect(formatSponsorRegisterValue("GRACE_PERIOD")).toBe("Under review");
    expect(formatSponsorRegisterValue("REMOVED_REVOKED")).toBe("Licence revoked");
    expect(formatSponsorRegisterValue("NEWLY_GRANTED")).toBe("Newly granted");
    expect(formatSponsorRegisterValue("ACTIVE")).toBe("Active");
    expect(formatSponsorRegisterValue("A rating")).toBe("A rating");
    expect(formatSponsorTransition("GRACE_PERIOD", "REMOVED_REVOKED")).toBe("Under review → Licence revoked");
    expect(formatSponsorTransition("REMOVED_REVOKED", "ACTIVE")).toBe("Licence revoked → Active");
  });
});

describe("heroSearchState reducer (P1 stuck search dropdown bug)", () => {
  it("clears stale matches, historical results, and searched flag when input drops under 3 chars", () => {
    let state = initialHeroSearchState<{ id: number }>();
    state = heroSearchReducer(state, { type: "liveResults", results: [{ id: 1 }, { id: 2 }] });
    expect(state.searched).toBe(true);
    expect(state.results).toHaveLength(2);

    state = heroSearchReducer(state, { type: "reset" });
    expect(state).toEqual({
      results: [],
      historical: [],
      loading: false,
      historicalLoading: false,
      searched: false,
      unavailable: false,
    });
  });

  it("formats live active sponsor count when loaded and falls back to 124,000+", () => {
    expect(formatActiveSponsorsCount(141472)).toBe("141,472");
    expect(formatActiveSponsorsCount(undefined)).toBe("124,000+");
    expect(formatActiveSponsorsCount(0)).toBe("124,000+");
  });
});

describe("groupRecentRevocations (P2 duplicate multi-route rows bug)", () => {
  it("collapses repeated rows for the same organisation into one entry with combined routes", () => {
    const raw = [
      { id: 101, currentName: "KINGDOM MANDATE CENTRE", townCity: "London", route: "Skilled Worker", removedAt: "2026-12-22" },
      { id: 102, currentName: "KINGDOM MANDATE CENTRE", townCity: "London", route: "Tier 2 Ministers of Religion", removedAt: "2026-12-22" },
      { id: 103, currentName: "KINGDOM MANDATE CENTRE", townCity: "London", route: "Religious Worker", removedAt: "2026-12-22" },
      { id: 204, currentName: "ACME CARE LTD", townCity: "Birmingham", route: "Skilled Worker", removedAt: "2026-12-21" },
    ];
    const grouped = groupRecentRevocations(raw);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].id).toBe(101);
    expect(grouped[0].routes).toEqual([
      "Skilled Worker",
      "Tier 2 Ministers of Religion",
      "Religious Worker",
    ]);
    expect(formatGroupedRevocationMeta(grouped[0])).toBe("London · Skilled Worker + 2 more routes");
    expect(formatGroupedRevocationMeta(grouped[1])).toBe("Birmingham · Skilled Worker");
  });
});

describe("HowItWorks copy truth (P1 plan limit contradiction & UTC casing bug)", () => {
  it("preserves uppercase UTC when lowercasing initial letter of timing copy", () => {
    expect(lowercaseInitialPreservingAcronyms("Twice-daily digest at 07:00 and 19:00 UTC")).toBe(
      "twice-daily digest at 07:00 and 19:00 UTC",
    );
  });

  it("states actual 3 and 5 employer watch limits and never outputs lowercase utc", () => {
    const steps = buildHowItWorksSteps();
    const combined = steps.map((s) => `${s.title} ${s.body}`).join(" ");
    expect(combined).toContain("3");
    expect(combined).toContain("5");
    expect(combined).not.toContain("one or five");
    expect(combined).not.toMatch(/\butc\b/);
    expect(combined).toContain("UTC");
  });
});
