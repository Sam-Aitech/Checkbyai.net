import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ queue: false, reminders: vi.fn(), emails: vi.fn(), register: vi.fn(), sweep: vi.fn() }));
vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../services/jobQueue", () => ({ isQueueAvailable: () => m.queue }));
vi.mock("../../services/reviewNotifications", () => ({ remindStalePendingReviews: m.reminders }));
vi.mock("../../routes/billing", () => ({ retryPendingPurchaseEmails: m.emails }));
vi.mock("../sponsorMonitorJob", () => ({ checkAndTriggerIfNeeded: m.register }));
vi.mock("../pdfUploadStore", () => ({ sweepStalePdfUploads: m.sweep }));

import { runHourlyMaintenance } from "../hourlyMaintenance";

beforeEach(() => { vi.clearAllMocks(); m.queue = false; for (const f of [m.reminders, m.emails, m.register, m.sweep]) f.mockResolvedValue(0); });

it("runs every check, even when an earlier one fails", async () => {
  m.reminders.mockRejectedValue(new Error("boom"));
  await runHourlyMaintenance();
  expect(m.emails).toHaveBeenCalledTimes(1);
  expect(m.register).toHaveBeenCalledTimes(1);
});
it("sweeps stored PDFs only when the queue that fills them is available", async () => {
  await runHourlyMaintenance();
  expect(m.sweep).not.toHaveBeenCalled();
  m.queue = true;
  await runHourlyMaintenance();
  expect(m.sweep).toHaveBeenCalledTimes(1);
});
