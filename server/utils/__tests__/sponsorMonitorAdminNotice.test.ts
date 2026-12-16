import { describe, expect, it, vi } from "vitest";
import { sendSponsorMonitorOutcomeNotice } from "../sponsorMonitorAdminNotice";

describe("Sponsor Monitor admin outcome notices", () => {
  it("does not email the admin for a successful run", async () => {
    const sendFailureNotice = vi.fn().mockResolvedValue(undefined);

    const notified = await sendSponsorMonitorOutcomeNotice(
      { success: true },
      sendFailureNotice,
    );

    expect(notified).toBe(false);
    expect(sendFailureNotice).not.toHaveBeenCalled();
  });

  it("keeps a failure actionable by sending one failure notice", async () => {
    const sendFailureNotice = vi.fn().mockResolvedValue(undefined);

    const notified = await sendSponsorMonitorOutcomeNotice(
      { success: false, error: "CSV validation failed" },
      sendFailureNotice,
    );

    expect(notified).toBe(true);
    expect(sendFailureNotice).toHaveBeenCalledOnce();
    expect(sendFailureNotice).toHaveBeenCalledWith("CSV validation failed");
  });
});
