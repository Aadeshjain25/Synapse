# 0002 · Workspace tenancy; outsiders get 404

**Status:** Accepted (Phase 1, Part 4)

## Context

Every customer's code must stay invisible to every other customer, including the fact that a
workspace or repository exists.

## Decision

- All tenant data hangs off a `Workspace`. Users join through a `Membership` with a role
  (OWNER ⊃ ADMIN ⊃ MEMBER).
- Every workspace route sits under `/workspaces/:workspaceId` and passes `WorkspaceAccessGuard`,
  which loads the membership once per request. Non-members get **404**, not 403.
- `@RequireRole(...)` declares the minimum role per route; services enforce the finer rules
  (only owners manage owners; a workspace always keeps one owner).
- Every query filters by `workspaceId`, even after the guard.

## Consequences

- Probing ids reveals nothing.
- The permission matrix lives in one place (`workspace-roles.ts`) and the web mirrors it
  (`apps/web/lib/roles.ts`) only to hide controls; the API stays the authority.
