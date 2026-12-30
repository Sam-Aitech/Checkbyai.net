import express from "express";
import request from "supertest";
import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../db", () => {
  const boom = () => { db.calls++; throw new Error("database must not be used"); };
  return { db: { select: boom, execute: boom, insert: boom, update: boom, transaction: boom } };
});

import { finishJobRun, startJobRun } from "../../utils/jobTelemetry";
import { errorHandler } from "../../lib/errorHandler";
import { registerHealthRoutes } from "../health";
import { registerOpsRoutes } from "../ops";

const app = express();
registerHealthRoutes(app);
registerOpsRoutes(app);
app.use(errorHandler);

beforeEach(() => { db.calls = 0; vi.stubEnv("CRON_SECRET", "s3cret"); });

it.each(["/api/health", "/api/health/sponsor-monitor"])("%s answers without touching the database", async (path) => {
  const res = await request(app).get(path);
  expect(res.status).toBe(200);
  expect(db.calls).toBe(0);
});

it("still shows whether this instance is running the register job", async () => {
  const run = startJobRun("sponsorMonitorJob", "cron", "inline");
  expect((await request(app).get("/api/health")).body.data.sponsorMonitor.running).toBe(true);
  finishJobRun({ ...run, jobName: "sponsorMonitorJob", triggerSource: "cron", runMode: "inline", result: "success" });
  expect((await request(app).get("/api/health")).body.data.sponsorMonitor.running).toBe(false);
});

it("the authenticated cron health check fails when the database is down", async () => {
  const res = await request(app).get("/api/ops/cron-ping/health").set("Authorization", "Bearer s3cret");
  expect(db.calls).toBeGreaterThan(0);
  expect(res.status).toBe(503);
  expect(res.body.database).toBe("error");
});
