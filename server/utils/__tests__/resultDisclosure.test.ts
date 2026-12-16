import { describe, expect, it } from "vitest";
import { RESULT_MESSAGES, finalVerdict, shapeVerificationForViewer } from "../resultDisclosure";

const checks17 = Array.from({ length: 17 }, (_, i) => ({ name: `Hidden Check ${i}`, passed: true, kind: "forensic" }));
const base = {
  id: 7,
  receiptId: "CBA-1",
  result: "genuine",
  reviewState: "auto_final",
  disclosureTier: "standard",
  adminStatus: "pending",
  viewedAt: null,
  analysisDetails: { checks: checks17 },
};
const now = new Date("2026-10-08T12:00:00Z");

describe("shapeVerificationForViewer", () => {
  it("gives credit tiers a verdict and message only, never check names or confidence", () => {
    for (const disclosureTier of ["standard", "single"]) {
      const { viewer } = shapeVerificationForViewer({ ...base, disclosureTier }, now);
      expect(viewer.verdict).toBe("genuine");
      expect(viewer.allChecksPassed).toBeUndefined();
      expect(JSON.stringify(viewer)).not.toContain("Hidden Check");
      expect(JSON.stringify(viewer)).not.toContain("confidence");
    }
  });

  it("gives unlimited an all-checks-passed flag, never a count or any check name", () => {
    const { viewer } = shapeVerificationForViewer({ ...base, disclosureTier: "unlimited" }, now);
    expect(viewer.allChecksPassed).toBe(true);
    const json = JSON.stringify(viewer);
    expect(json).not.toContain("Hidden Check");
    expect(json).not.toContain("checksTotal");
    expect(json).not.toContain("checksPassed");
    // 17 checks ran; nothing numeric about them may leave the server.
    expect(json).not.toMatch(/\b17\b/);
    expect(Object.values(viewer).filter((v) => typeof v === "number")).toEqual([viewer.verificationId]);
  });

  it("omits the flag when any check failed or on an admin-override row", () => {
    const failed = { ...base, disclosureTier: "unlimited", analysisDetails: { checks: [...checks17.slice(1), { name: "x", passed: false }] } };
    expect(shapeVerificationForViewer(failed, now).viewer.allChecksPassed).toBeUndefined();
    const override = { ...base, disclosureTier: "unlimited", analysisDetails: { checks: [{ name: "Admin Human Review Override", passed: true }] } };
    expect(shapeVerificationForViewer(override, now).viewer.allChecksPassed).toBeUndefined();
  });

  it("shows fake without the flag for unlimited", () => {
    const { viewer } = shapeVerificationForViewer({ ...base, result: "fake", disclosureTier: "unlimited" }, now);
    expect(viewer.verdict).toBe("fake");
    expect(viewer.allChecksPassed).toBeUndefined();
  });

  it.each([
    ["standard", RESULT_MESSAGES.pending],
    ["single", RESULT_MESSAGES.pending],
    ["unlimited", RESULT_MESSAGES.pendingUnlimited],
  ])("holds a pending result for %s with no verdict", (disclosureTier, message) => {
    const { viewer, markViewed } = shapeVerificationForViewer(
      { ...base, result: "suspicious", reviewState: "pending_review", disclosureTier },
      now,
    );
    expect(viewer.status).toBe("pending");
    expect(viewer.verdict).toBeNull();
    expect(viewer.message).toBe(message);
    expect(markViewed).toBe(false);
  });

  it("tells the customer when an admin asked for more details", () => {
    const { viewer } = shapeVerificationForViewer(
      { ...base, result: "suspicious", reviewState: "pending_review", needsMoreInfo: true },
      now,
    );
    expect(viewer.message).toBe(RESULT_MESSAGES.needsMoreInfo);
    expect(viewer.needsMoreInfo).toBe(true);
  });

  it("releases the verdict once an admin decides, whatever the engine said", () => {
    const fake = shapeVerificationForViewer(
      { ...base, result: "suspicious", reviewState: "admin_final", adminStatus: "fake" },
      now,
    ).viewer;
    expect(fake.verdict).toBe("fake");
    const genuine = shapeVerificationForViewer(
      { ...base, result: "suspicious", reviewState: "admin_final", adminStatus: "approved" },
      now,
    ).viewer;
    expect(genuine.verdict).toBe("genuine");
  });

  describe("saved results", () => {
    const single = { ...base, disclosureTier: "single" };

    it("a single-check result stays readable in the account, long after the first view", () => {
      const viewedAt = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
      for (const consume of [true, false]) {
        const { viewer, markViewed } = shapeVerificationForViewer({ ...single, viewedAt }, now, { consume });
        expect(viewer.status).toBe("ready");
        expect(viewer.verdict).toBe("genuine");
        expect(markViewed).toBe(false);
      }
    });

    it("a result opened for the first time in a list is shown, not hidden", () => {
      const { viewer } = shapeVerificationForViewer(single, now, { consume: false });
      expect(viewer.status).toBe("ready");
      expect(viewer.verdict).toBe("genuine");
    });
  });

  describe("admin note for the customer", () => {
    it("is returned with a final result", () => {
      const row = { ...base, customerNote: "  Please also confirm the CoS number with your employer.  " };
      expect(shapeVerificationForViewer(row, now).viewer.adminNote).toBe("Please also confirm the CoS number with your employer.");
    });
    it("is returned while a result is still pending", () => {
      const row = { ...base, reviewState: "pending_review", customerNote: "Send us your offer letter." };
      const { viewer } = shapeVerificationForViewer(row, now);
      expect(viewer.status).toBe("pending");
      expect(viewer.adminNote).toBe("Send us your offer letter.");
    });
    it("is null when empty or blank", () => {
      expect(shapeVerificationForViewer(base, now).viewer.adminNote).toBeNull();
      expect(shapeVerificationForViewer({ ...base, customerNote: "   " }, now).viewer.adminNote).toBeNull();
    });
    it("never returns the internal review reasoning", () => {
      const row = { ...base, adminFeedback: "Producer string mismatch, internal rule", customerNote: null } as any;
      expect(JSON.stringify(shapeVerificationForViewer(row, now).viewer)).not.toContain("Producer string");
    });
  });
});

describe("finalVerdict", () => {
  it("honours an admin ruling on a legacy row with no review state", () => {
    expect(finalVerdict({ id: 1, receiptId: null, result: "suspicious", reviewState: null, adminStatus: "fake" })).toBe("fake");
    expect(finalVerdict({ id: 1, receiptId: null, result: "suspicious", reviewState: null, adminStatus: "approved" })).toBe("genuine");
  });
  it("keeps the legacy engine result when no admin ruled", () => {
    expect(finalVerdict({ id: 1, receiptId: null, result: "genuine", reviewState: null, adminStatus: "pending" })).toBe("genuine");
  });
});

describe("a result held for probing", () => {
  it("looks like any other pending result to every tier, and never exposes the reason", () => {
    for (const disclosureTier of ["standard", "single", "unlimited"]) {
      const held = {
        ...base,
        disclosureTier,
        result: "genuine",
        reviewState: "pending_review",
        pendingReason: "probe_hold",
        analysisDetails: { checks: checks17, probeAssessment: { reason: "user_exact", userExact: 3, userSimilar: 3, globalExact: 3 } },
      };
      const { viewer } = shapeVerificationForViewer(held as any, now);
      expect(viewer.status, disclosureTier).toBe("pending");
      expect(viewer.verdict, disclosureTier).toBeNull();
      const text = JSON.stringify(viewer);
      expect(text, disclosureTier).not.toMatch(/probe|user_exact|variant|flag/i);
    }
  });
});
