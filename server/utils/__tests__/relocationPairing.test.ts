import { describe, it, expect } from "vitest";
import { pairRelocations, type RelocationCandidate } from "../fuzzyMatcher";

// Fixtures are real register rows from the 2026-09-15 → 2026-09-26 snapshots,
// where a sponsor's town/route change produced a new fingerprint and the old
// row was later reported as REMOVED_REVOKED.
const row = (fp: string, name: string, town: string | null, route: string | null): RelocationCandidate =>
  ({ fp, name, town, route });

describe("pairRelocations", () => {
  it("pairs a sponsor that moved town under the same name", () => {
    const removed = [row("old-tulip", "TulipCare", "Woodford Green", "Skilled Worker")];
    const added = [row("new-tulip", "TulipCare", "Loughton", "Skilled Worker")];

    expect(pairRelocations(removed, added)).toEqual([
      { oldFp: "old-tulip", newFp: "new-tulip", routeChanged: false },
    ]);
  });

  it("matches names case-insensitively and ignores surrounding whitespace", () => {
    const removed = [row("old", " HOTEL VENTURES LTD", "Hainault", "Skilled Worker")];
    const added = [row("new", "hotel ventures ltd ", "crawley", "Skilled Worker")];

    expect(pairRelocations(removed, added)).toHaveLength(1);
  });

  it("pairs each route of a multi-route sponsor with the same route at the new town", () => {
    const removed = [
      row("amd-mk-gbm", "Advanced Micro Devices (U.K.) Limited", "Milton Keynes", "Global Business Mobility: Senior or Specialist Worker"),
      row("amd-mk-sw", "Advanced Micro Devices (U.K.) Limited", "Milton Keynes", "Skilled Worker"),
    ];
    // Added in the opposite order to prove pairing is by route, not position.
    const added = [
      row("amd-cam-sw", "Advanced Micro Devices (U.K.) Limited", "CAMBRIDGE", "Skilled Worker"),
      row("amd-cam-gbm", "Advanced Micro Devices (U.K.) Limited", "CAMBRIDGE", "Global Business Mobility: Senior or Specialist Worker"),
    ];

    const pairs = pairRelocations(removed, added);

    expect(pairs).toHaveLength(2);
    expect(pairs).toContainEqual({ oldFp: "amd-mk-gbm", newFp: "amd-cam-gbm", routeChanged: false });
    expect(pairs).toContainEqual({ oldFp: "amd-mk-sw", newFp: "amd-cam-sw", routeChanged: false });
  });

  it("pairs a move that also renamed the route, flagging routeChanged", () => {
    const name = "Baptist Mid-MIssion of the United Kingdom of Great Britain and Northern Ireland";
    const removed = [row("bmm-old", name, "havant", "Tier 2 Ministers of Religion")];
    const added = [row("bmm-new", name, "Fareham", "Religious Worker")];

    expect(pairRelocations(removed, added)).toEqual([
      { oldFp: "bmm-old", newFp: "bmm-new", routeChanged: true },
    ]);
  });

  it("never claims one added row for two removed rows", () => {
    const removed = [
      row("a", "Pico Global Ltd.", "London", "Skilled Worker"),
      row("b", "Pico Global Ltd.", "London", "Global Business Mobility: Senior or Specialist Worker"),
    ];
    const added = [row("c", "Pico Global Ltd.", "Cheshire", "Skilled Worker")];

    const pairs = pairRelocations(removed, added);

    expect(pairs).toEqual([{ oldFp: "a", newFp: "c", routeChanged: false }]);
  });

  it.each([
    ["EPI CONSULTANT LIMITED", "DIGI CONSULTANTS LTD"],
    ["Onebite Limited", "Phone Bite UK"],
    ["Evoke Design & Build Ltd", "B&M Design & Build Ltd"],
    ["Tech Corp LTD", "Tech Corp Limited"], // suffix variants are Phase E's job, not a relocation
  ])("does not pair different names: %s vs %s", (removedName, addedName) => {
    const removed = [row("old", removedName, "London", "Skilled Worker")];
    const added = [row("new", addedName, "Romford", "Skilled Worker")];

    expect(pairRelocations(removed, added)).toEqual([]);
  });

  it("ignores blank names and rows whose fingerprint did not change", () => {
    const removed = [row("blank", "  ", "London", "Skilled Worker"), row("same", "Acme", "Leeds", "Skilled Worker")];
    const added = [row("blank-2", "", "Leeds", "Skilled Worker"), row("same", "Acme", "Leeds", "Skilled Worker")];

    expect(pairRelocations(removed, added)).toEqual([]);
  });

  it("does not mutate its inputs", () => {
    const removed = Object.freeze([row("old", "TulipCare", "Woodford Green", "Skilled Worker")]);
    const added = Object.freeze([row("new", "TulipCare", "Loughton", "Skilled Worker")]);

    expect(() => pairRelocations(removed, added)).not.toThrow();
    expect(removed).toHaveLength(1);
    expect(added).toHaveLength(1);
  });
});
