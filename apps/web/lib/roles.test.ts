import { describe, expect, it } from "vitest";

import {
  assignableRoles,
  canAdmin,
  canManageMember,
  hasAtLeast,
  isOwner,
} from "./roles";

describe("roles", () => {
  it("ranks OWNER above ADMIN above MEMBER", () => {
    expect(hasAtLeast("OWNER", "ADMIN")).toBe(true);
    expect(hasAtLeast("ADMIN", "ADMIN")).toBe(true);
    expect(hasAtLeast("MEMBER", "ADMIN")).toBe(false);
  });

  it("canAdmin / isOwner", () => {
    expect(canAdmin("ADMIN")).toBe(true);
    expect(canAdmin("MEMBER")).toBe(false);
    expect(canAdmin(undefined)).toBe(false);
    expect(isOwner("OWNER")).toBe(true);
    expect(isOwner("ADMIN")).toBe(false);
  });

  it("only owners can hand out ownership", () => {
    expect(assignableRoles("OWNER")).toContain("OWNER");
    expect(assignableRoles("ADMIN")).toEqual(["MEMBER", "ADMIN"]);
    expect(assignableRoles("MEMBER")).toEqual([]);
  });

  it("admins manage non-owners; only owners manage owners", () => {
    expect(canManageMember("ADMIN", "MEMBER")).toBe(true);
    expect(canManageMember("ADMIN", "OWNER")).toBe(false);
    expect(canManageMember("OWNER", "OWNER")).toBe(true);
    expect(canManageMember("MEMBER", "MEMBER")).toBe(false);
  });
});
