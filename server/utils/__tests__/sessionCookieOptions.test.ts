import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionCookieOptions, SESSION_TTL_MS } from "../sessionSecurity";

afterEach(() => vi.unstubAllEnvs());

describe("sessionCookieOptions", () => {
  it("is Secure, HttpOnly, SameSite=Lax and host-only in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookieOptions()).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_MS,
    });
  });

  it("is not Secure outside production so local HTTP development keeps its session", () => {
    vi.stubEnv("NODE_ENV", "development");
    const options = sessionCookieOptions();
    expect(options.secure).toBeFalsy();
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
  });
});
