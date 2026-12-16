import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_HEADER_REFRESH_INTERVAL_MS,
  startAdminHeaderRefreshTimer,
} from "../shared/adminHeaderRefresh";

describe("admin header refresh timer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes on the one-minute cadence and stops when cleaned up", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    const stop = startAdminHeaderRefreshTimer(refresh);

    await vi.advanceTimersByTimeAsync(ADMIN_HEADER_REFRESH_INTERVAL_MS - 1);
    expect(refresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);

    stop();
    await vi.advanceTimersByTimeAsync(ADMIN_HEADER_REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
