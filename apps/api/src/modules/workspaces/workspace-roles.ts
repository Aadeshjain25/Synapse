import { WorkspaceRole } from '@prisma/client';

/** Higher number = more power. OWNER ⊃ ADMIN ⊃ MEMBER. */
const RANK: Record<WorkspaceRole, number> = {
  [WorkspaceRole.MEMBER]: 1,
  [WorkspaceRole.ADMIN]: 2,
  [WorkspaceRole.OWNER]: 3,
};

export const hasAtLeast = (actual: WorkspaceRole, required: WorkspaceRole) =>
  RANK[actual] >= RANK[required];

/**
 * Permission matrix (enforced by @RequireRole on routes + rules in services):
 *
 * | Action                                  | MEMBER | ADMIN | OWNER |
 * |-----------------------------------------|:------:|:-----:|:-----:|
 * | View workspace, members, repositories   |   ✓    |   ✓   |   ✓   |
 * | Leave workspace                         |   ✓    |   ✓   |  ✓*   |
 * | Rename workspace                        |        |   ✓   |   ✓   |
 * | Invite / revoke invitations             |        |   ✓   |   ✓   |
 * | Change MEMBER↔ADMIN, remove non-owners  |        |   ✓   |   ✓   |
 * | Grant/revoke OWNER, remove an owner     |        |       |   ✓   |
 * | Connect / edit / remove repositories    |        |   ✓   |   ✓   |
 * | Delete workspace                        |        |       |   ✓   |
 *
 * (*) A workspace must always keep at least one OWNER.
 */

/**
 * Swagger metadata for the `:workspaceId` path segment. The guard reads it from
 * the URL (not via @Param), so Swagger can't discover it on its own — without
 * this, the docs show "No parameters" and you can't fill in the id.
 */
export const WORKSPACE_ID_PARAM = {
  name: 'workspaceId',
  description: 'Workspace id (from GET /workspaces)',
  format: 'uuid',
} as const;
