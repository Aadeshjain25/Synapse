import type { WorkspaceRole } from "./auth";

const RANK: Record<WorkspaceRole, number> = { MEMBER: 1, ADMIN: 2, OWNER: 3 };

/** Mirrors the API's permission matrix (apps/api/.../workspace-roles.ts). */
export const hasAtLeast = (actual: WorkspaceRole, required: WorkspaceRole) =>
  RANK[actual] >= RANK[required];

export const canAdmin = (role: WorkspaceRole | undefined) =>
  !!role && hasAtLeast(role, "ADMIN");

export const isOwner = (role: WorkspaceRole | undefined) => role === "OWNER";

export const ROLE_LABEL: Record<WorkspaceRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MEMBER: "Member",
};

/** Roles `actor` may assign to someone else (owners can grant ownership). */
export function assignableRoles(actor: WorkspaceRole): WorkspaceRole[] {
  if (actor === "OWNER") return ["MEMBER", "ADMIN", "OWNER"];
  if (actor === "ADMIN") return ["MEMBER", "ADMIN"];
  return [];
}

/** Can `actor` change the role of / remove a member who currently has `target`? */
export function canManageMember(
  actor: WorkspaceRole,
  target: WorkspaceRole,
): boolean {
  if (!canAdmin(actor)) return false;
  return target !== "OWNER" || actor === "OWNER";
}
