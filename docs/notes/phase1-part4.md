# Phase 1 · Part 4 — Workspaces, roles & tenant isolation (notes)

> Branch: `phase1/part4-workspaces-roles`
> Status: ✅ built and checked in sandbox (70 unit tests) · ⏳ your local e2e run (Section 4)

## 1. What we built

### Endpoints (all require login)

| Method & path | Min role | What it does |
|---|---|---|
| `GET /workspaces` | — | Workspaces you belong to, with your role |
| `POST /workspaces` | — | Create one; you become OWNER |
| `GET /workspaces/:workspaceId` | MEMBER | Details + member count |
| `PATCH /workspaces/:workspaceId` | ADMIN | Rename |
| `DELETE /workspaces/:workspaceId` | OWNER | Delete it and everything in it |
| `GET /workspaces/:workspaceId/members` | MEMBER | Members with roles |
| `PATCH /workspaces/:workspaceId/members/:userId` | ADMIN | Change role (OWNER changes need OWNER) |
| `DELETE /workspaces/:workspaceId/members/:userId` | MEMBER* | Remove someone (ADMIN+) or leave (your own id) |
| `POST /workspaces/:workspaceId/invitations` | ADMIN | Invite by email → returns a one-time `acceptUrl` |
| `GET /workspaces/:workspaceId/invitations` | ADMIN | Pending invitations |
| `DELETE /workspaces/:workspaceId/invitations/:id` | ADMIN | Revoke |
| `POST /invitations/accept` | logged in | Accept with the token (email must match) |
| `GET/POST/PATCH/DELETE /workspaces/:workspaceId/repositories[/:id]` | MEMBER read · ADMIN write | Moved here from `/repositories` |

### Permission matrix (`workspace-roles.ts`)

| Action | MEMBER | ADMIN | OWNER |
|---|:-:|:-:|:-:|
| View workspace, members, repositories | ✓ | ✓ | ✓ |
| Leave | ✓ | ✓ | ✓ (not the last owner) |
| Rename, invite, revoke invites | | ✓ | ✓ |
| Change MEMBER ↔ ADMIN, remove non-owners | | ✓ | ✓ |
| Grant/revoke OWNER, remove an owner | | | ✓ |
| Connect / edit / remove repositories | | ✓ | ✓ |
| Delete workspace | | | ✓ |

### Key files
| File | Responsibility |
|---|---|
| `workspaces/guards/workspace-access.guard.ts` | **The tenant boundary.** Membership check (404) + role check (403) |
| `workspaces/decorators/require-role.decorator.ts` | `@RequireRole(WorkspaceRole.ADMIN)` on routes/controllers |
| `workspaces/decorators/current-membership.decorator.ts` | `@CurrentMembership()` — the verified membership |
| `workspaces/workspaces.service.ts` | Workspace CRUD, members, last-owner protection |
| `workspaces/invitations.service.ts` | Hashed single-use invite tokens, 7-day expiry, email match |
| `repositories/*` | Now scoped: every query has `workspaceId` from the membership |
| `common/slug.ts`, `common/uuid.ts` | Shared helpers (slug generation now used by signup and create) |

Also removed: the empty `users` module, and the temporary `workspaceId` field in repository DTOs
(the **known gap from Part 3 is closed**).

## 2. How a request is checked

```
GET /api/v1/workspaces/7d1c…/repositories        Authorization: Bearer <jwt>
 1. ThrottlerGuard     → rate limit per IP
 2. JwtAuthGuard       → valid token? → req.user = { id }                 else 401
 3. WorkspaceAccessGuard
      • :workspaceId is a UUID?                                            else 404
      • membership (user, workspace) exists?                               else 404  ← not 403!
      • role ≥ @RequireRole (default MEMBER)?                              else 403
      → req.membership = { workspaceId, role, … }
 4. Controller passes membership.workspaceId to the service — never a value from the body/query
 5. Service: prisma.repository.findFirst({ where: { id, workspaceId } })  other tenant's id → 404
```

## 3. Concepts (interview-ready)

**Why 404 instead of 403 for non-members?** 403 says "this exists but you can't see it" — that leaks which
workspace ids are real. 404 makes another tenant's workspace indistinguishable from one that doesn't exist.
GitHub does the same for private repos.

**Defence in depth.** Two independent layers: the guard blocks non-members, and *every* service query also
filters by `workspaceId`. Even if a future route forgets the guard, the query still can't return another
tenant's row.

**Never trust tenant ids from the client body.** The workspace comes from the URL and is *verified* against
your membership; the service only ever sees the verified id.

**RBAC with a role hierarchy.** Roles are ordered (OWNER > ADMIN > MEMBER), so "ADMIN+" is one comparison.
Route-level rules live in the decorator; *relationship* rules (only owners touch owners, last-owner
protection, leave-vs-remove) live in the service because they depend on who the target is.

**Invariant: at least one OWNER.** Checked before every demotion/removal of an owner → 409 Conflict.
Without it a workspace could become unmanageable.

**Invitation security.** 256-bit random token, only the SHA-256 is stored, single-use (conditional update
→ a double-click or replay accepts once), 7-day expiry (410 Gone), older pending invites revoked, and the
token only works for the invited email — a forwarded or leaked link is useless to anyone else.

**Status codes used:** 400 bad input · 401 not logged in · 403 role too low · 404 not found / not yours ·
409 conflict (duplicate, last owner) · 410 gone (expired/used invite).

## 4. What YOU run (Windows, PowerShell)

```powershell
cd C:\Users\ASUS\Desktop\synapse
git branch --show-current            # expect: phase1/part4-workspaces-roles
pnpm install
pnpm test                            # expect: Tests: 70 passed
pnpm --filter api test:e2e           # expect: 3 suites passed (health, auth, workspaces)
```

The new `workspaces.e2e-spec.ts` proves isolation with three real users (Alice, Bob, Carol):
stranger → 404 everywhere · invite → Carol can't use Bob's link (403) · MEMBER reads but can't write (403)
· promoted to ADMIN can write · can't touch the OWNER (403) · last owner can't leave (409) · removed → 404 again
· deleting a workspace deletes its repositories.

### Try it in Swagger (http://localhost:4000/docs, `pnpm dev`)
1. `POST /auth/login` as `owner@synapse.test` (password printed by `pnpm db:seed`) → copy `accessToken` → **Authorize**.
2. `GET /workspaces` → copy the *Synapse Demo* id.
3. `POST /workspaces/{id}/invitations` with `{ "email": "you@example.com", "role": "ADMIN" }` → copy the token from `acceptUrl`.
4. In a private window: sign up as `you@example.com`, then `POST /invitations/accept` with `{ "token": "…" }` → you're in.
5. `GET /workspaces/{id}/members` → three members.

### Merge and push (when tests pass)
Tell Claude "Part 4 passed" — it merges into `main`; you run `git push origin main`.

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| Old Swagger calls to `/repositories?workspaceId=` → 404 | Moved to `/workspaces/{workspaceId}/repositories` |
| `403 This action requires the ADMIN role` | Expected for MEMBERs — promote via `PATCH …/members/{userId}` |
| e2e `429` | Ran e2e many times in a minute — wait 60 s |
| Seeded `owner@synapse.test` password unknown | `pnpm db:seed` prints a new one |

## 6. Exit checklist
- [x] Workspace CRUD, members, invitations, accept
- [x] Global tenant guard: 404 for non-members, 403 for low roles
- [x] Repositories scoped to the workspace in URL + every query
- [x] Last-owner protection; owner-only ownership changes
- [x] 22 new unit tests (70 total) + isolation e2e
- [ ] **You:** unit + e2e pass locally; merged and pushed

## 7. Next — Part 5: GitHub
Create a GitHub App (you, on github.com — guided), install flow → `github_installations`, list and pick
repositories (real data replaces manual repo creation), verified webhooks with idempotency, and
"Sign in with GitHub" (D-2).
