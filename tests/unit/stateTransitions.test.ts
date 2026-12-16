import { PgDialect } from "drizzle-orm/pg-core";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  INCIDENT_TRANSITIONS,
  JOB_AUDIT_TRANSITIONS,
  SPONSOR_WATCH_TRANSITIONS,
  canTransition,
  isReviewStatusChangeAllowed,
  isTerminal,
  statesThatCanReach,
} from "@shared/stateTransitions";
import { incidentTickets, jobTriggerAudit, sponsorWatches } from "@shared/schema";
import { transitionWhere } from "../../server/utils/transitionGuard";

const dialect = new PgDialect();
const render = (cond: Parameters<PgDialect["sqlToQuery"]>[0]) => dialect.sqlToQuery(cond);

describe("transition tables", () => {
  it("incidents: resolved is final, and only an open incident can be auto-remediated", () => {
    expect(isTerminal(INCIDENT_TRANSITIONS, "resolved")).toBe(true);
    expect(statesThatCanReach(INCIDENT_TRANSITIONS, "auto-remediated")).toEqual(["open"]);
    expect(statesThatCanReach(INCIDENT_TRANSITIONS, "resolved").sort()).toEqual(["auto-remediated", "open"]);
    expect(canTransition(INCIDENT_TRANSITIONS, "resolved", "auto-remediated")).toBe(false);
  });

  it("sponsor watches: notified and cancelled are final, only a waiting watch moves", () => {
    expect(isTerminal(SPONSOR_WATCH_TRANSITIONS, "notified")).toBe(true);
    expect(isTerminal(SPONSOR_WATCH_TRANSITIONS, "cancelled")).toBe(true);
    expect(statesThatCanReach(SPONSOR_WATCH_TRANSITIONS, "notified")).toEqual(["pending_activation"]);
    expect(statesThatCanReach(SPONSOR_WATCH_TRANSITIONS, "cancelled")).toEqual(["pending_activation"]);
  });

  it("job audit: success and failed are final; running cannot be re-entered", () => {
    expect(isTerminal(JOB_AUDIT_TRANSITIONS, "success")).toBe(true);
    expect(isTerminal(JOB_AUDIT_TRANSITIONS, "failed")).toBe(true);
    expect(statesThatCanReach(JOB_AUDIT_TRANSITIONS, "running")).toEqual(["accepted"]);
    expect(statesThatCanReach(JOB_AUDIT_TRANSITIONS, "success").sort()).toEqual(["accepted", "running"]);
  });

  it("every target state named in a table is itself a state of that table", () => {
    for (const table of [INCIDENT_TRANSITIONS, SPONSOR_WATCH_TRANSITIONS, JOB_AUDIT_TRANSITIONS] as Record<string, readonly string[]>[]) {
      for (const targets of Object.values(table)) for (const t of targets) expect(Object.keys(table)).toContain(t);
    }
  });
});

describe("transitionWhere builds a guarded UPDATE condition", () => {
  it("a late auto-remediation cannot reach a resolved incident", () => {
    const { sql, params } = render(
      transitionWhere(eq(incidentTickets.id, 7), incidentTickets.status, INCIDENT_TRANSITIONS, "auto-remediated"),
    );
    expect(sql).toMatch(/"status" in \(/);
    expect(params).toContain(7);
    expect(params).toContain("open");
    expect(params).not.toContain("resolved");
  });

  it("cancel and notify only match a watch that is still waiting", () => {
    for (const to of ["cancelled", "notified"] as const) {
      const { params } = render(transitionWhere(eq(sponsorWatches.id, "w1"), sponsorWatches.status, SPONSOR_WATCH_TRANSITIONS, to));
      expect(params).toContain("pending_activation");
      expect(params).not.toContain("notified");
      expect(params).not.toContain("cancelled");
    }
  });

  it("a finished job audit row never matches 'running' or a second completion", () => {
    const running = render(transitionWhere(eq(jobTriggerAudit.triggerId, "t1"), jobTriggerAudit.status, JOB_AUDIT_TRANSITIONS, "running"));
    expect(running.params).toContain("accepted");
    expect(running.params).not.toContain("success");
    expect(running.params).not.toContain("failed");

    const failed = render(transitionWhere(eq(jobTriggerAudit.triggerId, "t1"), jobTriggerAudit.status, JOB_AUDIT_TRANSITIONS, "failed"));
    expect(failed.params).toEqual(expect.arrayContaining(["accepted", "running"]));
    expect(failed.params).not.toContain("success");
  });

  it("matches no row when nothing can reach the target state", () => {
    const { sql } = render(transitionWhere(eq(incidentTickets.id, 1), incidentTickets.status, INCIDENT_TRANSITIONS, "open"));
    expect(sql).toMatch(/false/);
  });
});

describe("isReviewStatusChangeAllowed", () => {
  it("allows any change while the report has not been sent", () => {
    for (const next of ["pending", "in_progress", "completed", undefined]) {
      expect(isReviewStatusChangeAllowed(false, next)).toBe(true);
      expect(isReviewStatusChangeAllowed(null, next)).toBe(true);
    }
  });

  it("regression: after the report is sent the review cannot move back from completed", () => {
    expect(isReviewStatusChangeAllowed(true, "pending")).toBe(false);
    expect(isReviewStatusChangeAllowed(true, "in_progress")).toBe(false);
  });

  it("still lets an admin edit other fields or re-assert completed after delivery", () => {
    expect(isReviewStatusChangeAllowed(true, undefined)).toBe(true);
    expect(isReviewStatusChangeAllowed(true, "completed")).toBe(true);
  });
});
