import { describe, expect, it } from "vitest";
import { parseAdminSession } from "../../client/src/lib/adminSession";

const admin = { id: "u1", email: "boss@example.com", role: "admin" };

describe("parseAdminSession", () => {
  it("reads an admin out of the { success, data } envelope (the reload-to-login regression)", () => {
    const session = parseAdminSession({ success: true, data: admin });
    expect(session?.user.email).toBe("boss@example.com");
    expect(session?.isOwner).toBe(false);
  });

  it("reads isOwner from the enveloped user", () => {
    expect(parseAdminSession({ success: true, data: { ...admin, isOwner: true } })?.isOwner).toBe(true);
    expect(parseAdminSession({ success: true, data: { ...admin, isOwner: false } })?.isOwner).toBe(false);
  });

  it("only an explicit true counts as owner", () => {
    expect(parseAdminSession({ success: true, data: { ...admin, isOwner: "true" } })?.isOwner).toBe(false);
    expect(parseAdminSession({ success: true, data: { ...admin, isOwner: 1 } })?.isOwner).toBe(false);
  });

  it("still accepts a bare user object", () => {
    expect(parseAdminSession(admin)?.user.id).toBe("u1");
  });

  it("rejects non-admins, including a stored 'owner' role (ownership is derived, not stored)", () => {
    expect(parseAdminSession({ success: true, data: { ...admin, role: "user" } })).toBeNull();
    expect(parseAdminSession({ success: true, data: { ...admin, role: "owner" } })).toBeNull();
  });

  it("rejects empty, failure and malformed bodies", () => {
    expect(parseAdminSession(null)).toBeNull();
    expect(parseAdminSession(undefined)).toBeNull();
    expect(parseAdminSession("admin")).toBeNull();
    expect(parseAdminSession({ success: false, error: "Unauthorized" })).toBeNull();
    expect(parseAdminSession({ success: true, data: null })).toBeNull();
    expect(parseAdminSession({})).toBeNull();
  });

  it("does not mistake the envelope itself for a user", () => {
    // The old code treated this wrapper as the user and saw role === undefined.
    const wrapper = { success: true, data: admin };
    expect((wrapper as any).role).toBeUndefined();
    expect(parseAdminSession(wrapper)).not.toBeNull();
  });
});
