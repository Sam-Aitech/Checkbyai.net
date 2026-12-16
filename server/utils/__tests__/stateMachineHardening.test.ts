import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyStateMachine } from "../sponsorStateMachine";
import type { CsvDiffResult } from "../binaryRunner";

// Mock the DB and other external services
vi.mock("../../db", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(() => [])
        }))
      }))
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(() => []),
        onConflictDoNothing: vi.fn(() => [])
      }))
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: vi.fn(() => [])
        }))
      }))
    })),
    delete: vi.fn(() => ({
      where: vi.fn(() => [])
    })),
    execute: vi.fn(),
    transaction: vi.fn(),
  }
}));

vi.mock("../csvFingerprintBuilder", () => ({
  loadFingerprintSet: vi.fn(() => new Set())
}));

vi.mock("../../storage", () => ({
  storage: {
    getPendingWatchesByCompanyName: vi.fn(() => [])
  }
}));

vi.mock("../emailTemplates", () => ({
  buildEmail: vi.fn(),
}));

vi.mock("../notificationDispatcher", () => ({
  sendViaResend: vi.fn(),
}));

vi.mock("../adminAlert", () => ({
  sendAdminAlert: vi.fn().mockResolvedValue(undefined),
}));

// We need to import the mocked db to set its behavior
import { db } from "../../db";
import { storage } from "../../storage";
import { sponsorCanonical, companyWatches } from "@shared/schema";

describe("sponsorStateMachine - first run logic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (db.execute as any).mockResolvedValue({ rows: [{ cnt: 0 }] });
  });

  it("should NOT generate NEW_LICENCE changes during a massive first-run seed (>100k records)", async () => {
    const today = "2026-04-23";
    
    // 1. Setup mock for Phase A (empty canonical)
    (db.select as any).mockReturnValue({
      from: vi.fn(() => ({
        where: vi.fn(() => [])
      }))
    });

    // 2. Build a massive diff (simulating 100,001 additions)
    const largeAdditions = Array.from({ length: 100001 }, (_, i) => ({
      "Organisation Name": `Company ${i}`,
      "Town/City": "London",
      "Route": "Skilled Worker",
      "Type & Rating": "A rating",
      "fingerprint": `fp-${i}`
    }));

    const diff: CsvDiffResult = {
      Additions: largeAdditions,
      Deletions: [],
      Modifications: [],
      durationMs: 0
    };

    const result = await applyStateMachine(diff, today, "dummy_path");

    // 3. Verify changes array is empty (NEW_LICENCE suppressed)
    // We filter for NEW_LICENCE because other change types might still occur if there were any matches (none here)
    const newLicenceChanges = result.changes.filter(c => c.changeType === "NEW_LICENCE");
    expect(newLicenceChanges).toHaveLength(0);
    expect(result.addedCount).toBe(100001);
  });

  it("should NOT call storage.getPendingWatchesByCompanyName during a massive first-run seed", async () => {
    const today = "2026-04-23";
    
    // Empty canonical
    (db.select as any).mockReturnValue({
      from: vi.fn(() => ({
        where: vi.fn(() => [])
      }))
    });

    // Massive diff
    const largeAdditions = Array.from({ length: 10001 }, (_, i) => ({
      "Organisation Name": `Company ${i}`,
      "fingerprint": `fp-${i}`
    }));

    const diff: CsvDiffResult = {
      Additions: largeAdditions as any,
      Deletions: [],
      Modifications: [],
      durationMs: 0
    };

    await applyStateMachine(diff, today, "dummy_path");

    // Verify storage check was skipped
    expect(storage.getPendingWatchesByCompanyName).not.toHaveBeenCalled();
  });
});

describe("sponsorStateMachine - Phase D3 Auto-Sweeper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (db.execute as any).mockResolvedValue({ rows: [{ cnt: 1000 }] });
  });

  it("should auto-sweep stranded GRACE_PERIOD records to REMOVED_REVOKED", async () => {
    const today = "2026-04-23";

    const strandedRecords = [
      {
        fingerprint: "fp-stranded-1",
        currentName: "Stranded Corp Ltd",
        consecutiveMisses: 2,
      },
    ];

    (db.select as any).mockReturnValue({
      from: vi.fn(() => ({
        where: vi.fn().mockResolvedValue(strandedRecords),
      })),
    });

    const diff: CsvDiffResult = {
      Additions: [],
      Deletions: [],
      Modifications: [],
      durationMs: 0,
    };

    const result = await applyStateMachine(diff, today, "dummy_path");

    expect(result.removedCount).toBe(1);
    const autoSweptChange = result.changes.find(
      (c) => c.fingerprint === "fp-stranded-1" && c.changeType === "REMOVED_REVOKED",
    );
    expect(autoSweptChange).toBeDefined();
    expect(autoSweptChange?.previousValue).toBe("GRACE_PERIOD");
    expect(autoSweptChange?.newValue).toBe("REMOVED_REVOKED");
    expect(autoSweptChange?.organisationName).toBe("Stranded Corp Ltd");
  });

  it("should filter out records already processed in Phase D/D2 in the current run", async () => {
    const today = "2026-04-23";

    (db.select as any).mockReturnValue({
      from: vi.fn(() => ({
        where: vi.fn(() =>
          Promise.resolve([
            {
              id: 1,
              fingerprint: "fp-deleted-today",
              currentName: "Deleted Today Corp",
              townCity: "London",
              typeRating: "Worker (A rating)",
              route: "Skilled Worker",
              status: "ACTIVE",
              grantedAt: "2025-01-01",
              consecutiveMisses: 0,
              historicalNames: [],
            },
          ]),
        ),
      })),
    });

    const diff: CsvDiffResult = {
      Additions: [],
      Deletions: [
        {
          "Organisation Name": "Deleted Today Corp",
          "Town/City": "London",
          "Route": "Skilled Worker",
          "Type & Rating": "Worker (A rating)",
          "fingerprint": "fp-deleted-today",
        },
      ],
      Modifications: [],
      durationMs: 0,
    };

    const result = await applyStateMachine(diff, today, "dummy_path");

    // "fp-deleted-today" was moved to GRACE_PERIOD in Phase D.
    // So Phase D3 auto-sweeper should filter it out and NOT sweep it from GRACE_PERIOD -> REMOVED_REVOKED.
    const autoSweptInD3 = result.changes.filter(
      (c) => c.fingerprint === "fp-deleted-today" && c.previousValue === "GRACE_PERIOD",
    );
    expect(autoSweptInD3).toHaveLength(0);
  });
});

describe("sponsorStateMachine - relocation reconciliation (Phase E)", () => {
  const today = "2026-09-26";
  const oldRow = {
    id: 7,
    fingerprint: "tulipcare|woodford green|skilled worker",
    currentName: "TulipCare",
    townCity: "Woodford Green",
    typeRating: "Worker (A rating)",
    route: "Skilled Worker",
    status: "ACTIVE",
    grantedAt: "2024-03-01",
    consecutiveMisses: 0,
    historicalNames: ["Tulip Care"],
  };
  const deletion = (route: string) => ({
    "Organisation Name": "TulipCare",
    "Town/City": "Woodford Green",
    "Route": route,
    "Type & Rating": "Worker (A rating)",
    "fingerprint": oldRow.fingerprint,
  });
  const addition = (fp: string, route: string) => ({
    "Organisation Name": "TulipCare",
    "Town/City": "Loughton",
    "Route": route,
    "Type & Rating": "Worker (A rating)",
    "fingerprint": fp,
  });

  // Records every db.update(table).set(values).where(...) call.
  let updates: Array<{ table: unknown; values: Record<string, unknown> }>;
  let deletes: unknown[];
  let mergeUpdateRows: Array<{ fingerprint: string }>;

  beforeEach(() => {
    vi.clearAllMocks();
    updates = [];
    deletes = [];
    (db.execute as any).mockResolvedValue({ rows: [{ cnt: 1000 }] });
    (db.select as any).mockReturnValue({
      from: vi.fn(() => ({ where: vi.fn(() => Promise.resolve([oldRow])) })),
    });
    mergeUpdateRows = [{ fingerprint: "merged" }];
    (db.update as any).mockImplementation((table: unknown) => ({
      set: vi.fn((values: Record<string, unknown>) => {
        updates.push({ table, values });
        const isMerge = table === sponsorCanonical && "historicalNames" in values;
        return { where: vi.fn(() => ({ returning: vi.fn(() => (isMerge ? mergeUpdateRows : [])) })) };
      }),
    }));
    (db.transaction as any).mockImplementation(async (work: (tx: unknown) => unknown) => work(db));
    (db.delete as any).mockImplementation((table: unknown) => {
      deletes.push(table);
      return { where: vi.fn(() => []) };
    });
  });

  const run = (route: string) =>
    applyStateMachine(
      {
        Additions: [addition(`tulipcare|loughton|${route.toLowerCase()}`, route)],
        Deletions: [deletion("Skilled Worker")],
        Modifications: [],
        durationMs: 0,
      },
      today,
      "dummy_path",
    );

  it("migrates a town move silently: no NEW_LICENCE, no revocation, no event", async () => {
    const result = await run("Skilled Worker");

    expect(result.changes).toEqual([]);
    expect(result.addedCount).toBe(0);
    expect(result.gracePeriodCount).toBe(0);
    expect(deletes).toContain(sponsorCanonical);
    const merged = updates.find((u) => u.table === sponsorCanonical && u.values.status === "ACTIVE" && "historicalNames" in u.values);
    expect(merged?.values).toMatchObject({
      currentName: "TulipCare",
      grantedAt: "2024-03-01",
      historicalNames: ["Tulip Care"],
    });
  });

  it("re-points company watches from the old fingerprint to the new one", async () => {
    await run("Skilled Worker");

    const watchUpdate = updates.find((u) => u.table === companyWatches);
    expect(watchUpdate?.values).toEqual({
      fingerprint: "tulipcare|loughton|skilled worker",
      townCity: "Loughton",
    });
  });

  it("emits ROUTE_CHANGE (not NEW_LICENCE) when the move also changed route", async () => {
    const result = await run("Global Business Mobility: Senior or Specialist Worker");

    expect(result.changes).toEqual([
      {
        organisationName: "TulipCare",
        changeType: "ROUTE_CHANGE",
        previousValue: "Skilled Worker",
        newValue: "Global Business Mobility: Senior or Specialist Worker",
        fingerprint: "tulipcare|loughton|global business mobility: senior or specialist worker",
      },
    ]);
  });

  it("does not merge when the sponsor still has another live site (could hide a real revocation)", async () => {
    const otherSite = { ...oldRow, id: 8, fingerprint: "tulipcare|leeds|skilled worker", townCity: "Leeds" };
    (db.select as any).mockReturnValue({
      from: vi.fn(() => ({ where: vi.fn(() => Promise.resolve([oldRow, otherSite])) })),
    });

    const result = await run("Skilled Worker");

    expect(deletes).not.toContain(sponsorCanonical);
    expect(updates.some((u) => u.table === companyWatches)).toBe(false);
    // (the shared select mock also feeds otherSite to the D3 sweeper — ignore that row)
    const relocationChanges = result.changes.filter((c) => c.fingerprint !== otherSite.fingerprint);
    expect(relocationChanges.map((c) => c.changeType)).toEqual(["NEW_LICENCE"]);
  });

  it("aborts the merge and keeps NEW_LICENCE when the new canonical row is missing", async () => {
    mergeUpdateRows = [];

    const result = await run("Skilled Worker");

    expect(deletes).not.toContain(sponsorCanonical);
    expect(updates.some((u) => u.table === companyWatches)).toBe(false);
    expect(result.changes.map((c) => c.changeType)).toEqual(["NEW_LICENCE"]);
    expect(result.addedCount).toBe(1);
  });
});

