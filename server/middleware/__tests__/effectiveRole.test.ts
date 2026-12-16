import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { effectiveRole, getOwnerEmails } from "../effectiveRole";

const saved = { owner: process.env.OWNER_EMAILS, admin: process.env.ADMIN_EMAIL };

beforeEach(() => {
  delete process.env.OWNER_EMAILS;
  delete process.env.ADMIN_EMAIL;
});

afterEach(() => {
  if (saved.owner === undefined) delete process.env.OWNER_EMAILS;
  else process.env.OWNER_EMAILS = saved.owner;
  if (saved.admin === undefined) delete process.env.ADMIN_EMAIL;
  else process.env.ADMIN_EMAIL = saved.admin;
});

describe("getOwnerEmails", () => {
  it("is empty when nothing is configured (fail closed)", () => {
    expect(getOwnerEmails().size).toBe(0);
  });

  it("falls back to ADMIN_EMAIL when OWNER_EMAILS is unset or blank", () => {
    process.env.ADMIN_EMAIL = "Boss@Example.com";
    expect([...getOwnerEmails()]).toEqual(["boss@example.com"]);
    process.env.OWNER_EMAILS = "   ";
    expect([...getOwnerEmails()]).toEqual(["boss@example.com"]);
  });

  it("OWNER_EMAILS takes precedence over ADMIN_EMAIL and supports a list", () => {
    process.env.ADMIN_EMAIL = "boss@example.com";
    process.env.OWNER_EMAILS = " One@Example.com , two@example.com,, ";
    expect([...getOwnerEmails()].sort()).toEqual(["one@example.com", "two@example.com"]);
  });
});

describe("effectiveRole", () => {
  it("promotes an admin whose email is an owner email, ignoring case and whitespace", () => {
    process.env.ADMIN_EMAIL = "boss@example.com";
    expect(effectiveRole({ role: "admin", email: "  BOSS@example.com " })).toBe("owner");
  });

  it("leaves other admins as admin", () => {
    process.env.ADMIN_EMAIL = "boss@example.com";
    expect(effectiveRole({ role: "admin", email: "second@example.com" })).toBe("admin");
  });

  it("nobody is an owner when no owner is configured", () => {
    expect(effectiveRole({ role: "admin", email: "boss@example.com" })).toBe("admin");
  });

  it("an owner email alone never grants admin: only stored admins can be owners", () => {
    process.env.ADMIN_EMAIL = "boss@example.com";
    expect(effectiveRole({ role: "user", email: "boss@example.com" })).toBe("user");
    expect(effectiveRole({ role: null, email: "boss@example.com" })).toBe("viewer");
  });

  it("never trusts a stored 'owner' role", () => {
    process.env.ADMIN_EMAIL = "boss@example.com";
    expect(effectiveRole({ role: "owner", email: "intruder@example.com" })).toBe("admin");
    expect(effectiveRole({ role: "owner", email: "boss@example.com" })).toBe("owner");
  });

  it("handles missing users and emails", () => {
    process.env.ADMIN_EMAIL = "boss@example.com";
    expect(effectiveRole(undefined)).toBe("viewer");
    expect(effectiveRole(null)).toBe("viewer");
    expect(effectiveRole({ role: "admin", email: null })).toBe("admin");
  });

  it("leaves the other ranks unchanged", () => {
    process.env.ADMIN_EMAIL = "boss@example.com";
    for (const role of ["viewer", "support", "analyst", "billing"]) {
      expect(effectiveRole({ role, email: "boss@example.com" })).toBe(role);
    }
  });
});
