import { describe, expect, it, vi } from "vitest";

vi.mock("@replit/connectors-sdk", () => ({ ReplitConnectors: class { proxy = vi.fn(); } }));

import { sender } from "../brevoBackup";

describe("brevoBackup sender parsing", () => {
  it("parses a display name and address", () => {
    expect(sender("CheckByAI <noreply@checkbyai.net>")).toEqual({ name: "CheckByAI", email: "noreply@checkbyai.net" });
  });

  it("parses a bare address", () => {
    expect(sender("noreply@checkbyai.net")).toEqual({ email: "noreply@checkbyai.net" });
  });

  it("accepts an empty display name", () => {
    expect(sender("<noreply@checkbyai.net>")).toEqual({ name: "", email: "noreply@checkbyai.net" });
  });

  it("rejects senders outside checkbyai.net", () => {
    expect(() => sender("Eve <eve@example.com>")).toThrow("Brevo backup sender must use checkbyai.net");
  });

  it("rejects pathological input quickly instead of backtracking", () => {
    const start = Date.now();
    expect(() => sender(`${" ".repeat(50_000)}<`)).toThrow();
    expect(Date.now() - start).toBeLessThan(500);
  });
});
