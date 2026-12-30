import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ schedule: vi.fn(), runPaidAlerts: vi.fn().mockResolvedValue({ status: "ok" }) }));
vi.mock("node-cron", () => ({ default: { schedule: mocks.schedule }, schedule: mocks.schedule }));
vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../services/paidAlerts", () => ({ runPaidAlerts: mocks.runPaidAlerts, PAID_ALERT_CRON: "0 7,8,18,19 * * *" }));

import { startCentralScheduler } from "../scheduler";

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it.each(["", "true"])("registers one paid alert timer whatever the old digest flag says (%j)", async (flag) => {
  vi.stubEnv("CUTOVER_CONSOLIDATED_NOTIFICATIONS", flag);
  startCentralScheduler();
  const alerts = mocks.schedule.mock.calls.filter(([cron]) => String(cron).includes("7"));
  expect(alerts.map(([cron]) => cron)).toEqual(["0 7,8,18,19 * * *"]);
  await alerts[0][1]();
  expect(mocks.runPaidAlerts).toHaveBeenCalledTimes(1);
});
