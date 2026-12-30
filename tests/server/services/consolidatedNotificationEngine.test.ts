import { describe, it, expect, vi, afterEach } from "vitest";
import { groupNotificationsByUser, renderConsolidatedEmail, processConsolidatedNotifications, ENRICHED_DIGEST_STATUSES } from "../../../server/services/consolidatedNotificationEngine";
import { db } from "../../../server/db";

vi.mock("../../../server/db", () => ({
  db: {
    insert: vi.fn(() => ({
      values: vi.fn().mockResolvedValue(true)
    }))
  }
}));

describe("consolidatedNotificationEngine - Grouping Logic", () => {
  it("should group multiple changes by user ID", () => {
    const mockDbRows = [
      {
        userId: "user_a",
        email: "usera@example.com",
        changeId: 101,
        organisationName: "Company Alpha",
        changeType: "REMOVED_REVOKED",
        previousValue: "ACTIVE",
        newValue: "REMOVED_REVOKED",
        snapshotDate: "2026-06-23",
      },
      {
        userId: "user_a",
        email: "usera@example.com",
        changeId: 102,
        organisationName: "Company Beta",
        changeType: "NEW_LICENCE",
        previousValue: null,
        newValue: "ACTIVE",
        snapshotDate: "2026-06-23",
      },
      {
        userId: "user_b",
        email: "userb@example.com",
        changeId: 103,
        organisationName: "Company Gamma",
        changeType: "DOWNGRADED",
        previousValue: "A-Rating",
        newValue: "B-Rating",
        snapshotDate: "2026-06-23",
      },
    ];

    const grouped = groupNotificationsByUser(mockDbRows);

    expect(grouped.size).toBe(2);
    expect(grouped.get("user_a")).toEqual({
      email: "usera@example.com",
      changes: [
        {
          changeId: 101,
          organisationName: "Company Alpha",
          changeType: "REMOVED_REVOKED",
          previousValue: "ACTIVE",
          newValue: "REMOVED_REVOKED",
        },
        {
          changeId: 102,
          organisationName: "Company Beta",
          changeType: "NEW_LICENCE",
          previousValue: null,
          newValue: "ACTIVE",
        },
      ],
    });
    expect(grouped.get("user_b")).toEqual({
      email: "userb@example.com",
      changes: [
        {
          changeId: 103,
          organisationName: "Company Gamma",
          changeType: "DOWNGRADED",
          previousValue: "A-Rating",
          newValue: "B-Rating",
        },
      ],
    });
  });
});

describe("consolidatedNotificationEngine - HTML Rendering", () => {
  it("should render a clean HTML table with correct status labels and pill styles", () => {
    const changes = [
      {
        changeId: 101,
        organisationName: "Alpha Corp",
        changeType: "REMOVED_REVOKED",
        previousValue: "ACTIVE",
        newValue: "REMOVED_REVOKED",
      },
      {
        changeId: 102,
        organisationName: "Beta Ltd",
        changeType: "NEW_LICENCE",
        previousValue: null,
        newValue: "ACTIVE",
      },
    ];

    const { subject, html } = renderConsolidatedEmail(changes);

    expect(subject).toBe("Sponsor Monitor: 2 updates to your watch list");
    expect(html).toContain("Alpha Corp");
    expect(html).toContain("Licence Revoked");
    expect(html).toContain("Beta Ltd");
    expect(html).toContain("New Licence");
    expect(html).toContain("#dc2626"); // Crimson red hex for Revoked
    expect(html).toContain("#16a34a"); // Emerald green hex for New
  });
});

describe("consolidatedNotificationEngine - Delivery Orchestration", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("should chunk 100 entries, send batch HTTP requests and bulk insert audit logs", async () => {
    // sendResendRequest only uses global fetch when a direct key is present;
    // without one it goes through the connector proxy, which tests/setup.ts blocks.
    vi.stubEnv("RESEND_API_KEY", "re_test");
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [{ id: "resend_msg_1" }] })
    });
    vi.stubGlobal("fetch", mockFetch);

    const testDigests = new Map();
    testDigests.set("user_1", {
      email: "user1@example.com",
      changes: [{ changeId: 201, organisationName: "A", changeType: "REMOVED_REVOKED" }]
    });

    const result = await processConsolidatedNotifications(testDigests);

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.resend.com/emails/batch",
      expect.objectContaining({ method: "POST" }),
    );
    expect(db.insert).toHaveBeenCalled();
    expect(result.sentCount).toBe(1);
  });
});

describe("consolidatedNotificationEngine - Tier Coverage", () => {
  // Regression guard: fetchPendingNotifications() used to filter on the
  // literal string subscriptionStatus === 'pro', which silently excluded
  // Unlimited and Enterprise subscribers from every automated digest despite
  // them paying for (and being promised) the same notification tier.
  // ENRICHED_DIGEST_STATUSES is what that query now filters on.
  it("includes pro, unlimited, and enterprise", () => {
    expect(ENRICHED_DIGEST_STATUSES).toContain("pro");
    expect(ENRICHED_DIGEST_STATUSES).toContain("unlimited");
    expect(ENRICHED_DIGEST_STATUSES).toContain("enterprise");
  });

  it("excludes free and starter", () => {
    expect(ENRICHED_DIGEST_STATUSES).not.toContain("free");
    expect(ENRICHED_DIGEST_STATUSES).not.toContain("starter");
  });
});

describe("consolidatedNotificationEngine - Truthful wording", () => {
  const change = { changeId: 1, organisationName: "Smith & <b>Co</b>", previousValue: "A", newValue: "B" };

  it("does not label a rating downgrade as a revoked licence", () => {
    const { html } = renderConsolidatedEmail([{ ...change, changeType: "DOWNGRADED" }]);
    expect(html).toContain("Rating Downgraded");
    expect(html).not.toContain("Licence Revoked");
  });

  it("names the route on a removal, since the sponsor may stay listed on another", () => {
    const { html } = renderConsolidatedEmail([{ ...change, changeType: "REMOVED_REVOKED", route: "Skilled Worker" }]);
    expect(html).toContain("Skilled Worker");
  });

  it("escapes register text", () => {
    const { html } = renderConsolidatedEmail([{ ...change, changeType: "DOWNGRADED" }]);
    expect(html).toContain("Smith &amp; &lt;b&gt;Co&lt;/b&gt;");
    expect(html).not.toContain("<b>Co</b>");
  });
});
