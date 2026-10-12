# Phase 1 · Part 2 — Database model (notes)

> Branch: `phase1/part2-database-model` · Design doc: [`docs/database.md`](../database.md)
> Status: ✅ built and checked in sandbox · ⏳ you generate the migration + run it (Section 3)

## 1. What we did

1. **Replaced the schema** with the Phase 1 model — 10 tables:
   `users`, `auth_identities`, `sessions`, `workspaces`, `memberships`, `workspace_invitations`,
   `github_installations`, `github_webhook_deliveries`, `repositories`, `scans`.
   Read the reasons for each choice in `docs/database.md` (13 decisions — interview gold).
2. **Deleted the two old migrations.** They described the old single-table design; there's no
   production data, so we start clean with **one `init` migration that you generate** (Section 3.3).
3. **Seed script** `packages/database/prisma/seed.ts` — idempotent; creates workspace *Synapse Demo*
   with `owner@synapse.test` (OWNER) and `member@synapse.test` (MEMBER). Password = `SEED_DEMO_PASSWORD` from `.env`, or a random one printed by the seed.
   Refuses to run with `NODE_ENV=production`. Wired via `prisma.config.ts → migrations.seed`,
   so `pnpm db:reset` re-seeds automatically.
4. **API adapted:**
   - `organizations` module renamed to `workspaces` (decision D-1).
   - `repositories` DTOs/entity/service match the new schema. `workspaceId` is sent by the client
     **temporarily** — Part 4 takes it from the logged-in user instead.
   - `:id` routes validate UUIDs (`ParseUUIDPipe`) → bad ids get 400, not a 500 from Postgres.
   - Error mapping: duplicate repo → 409, unknown workspace → 400, missing repo → 404.
5. **Tests:** +8 real repository-service tests → **21 tests** total.
6. **Deps:** `argon2` (password hashing, used by seed now and auth in Part 3), `tsx` (runs the seed).

**Sandbox checks:** schema valid ✅ · `pnpm lint` ✅ · `pnpm check-types` ✅ · `pnpm test` ✅ 21 · `pnpm build` ✅

## 2. Concepts (interview-ready)

**Multi-tenancy (shared DB, tenant column).** All customers share tables; each row carries
`workspace_id`; every query filters by it. Cheapest to run; the risk is a missing filter → Part 4 adds
a central guard + isolation tests. Alternatives: schema-per-tenant, DB-per-tenant (more isolation, more ops).

**Why hash refresh tokens?** Same reason as passwords: if the DB leaks, the attacker can't use them.
SHA-256 is enough here because tokens are long random strings (no dictionary attack possible);
passwords need a slow hash (argon2) because humans pick guessable ones.

**Refresh-token rotation + reuse detection.** Each refresh issues a new token and revokes the old one
(same `family_id`). If a revoked token shows up again, someone copied it → revoke the family, force login.

**Migrations.** A migration is a versioned SQL file that moves the DB from one schema version to the next.
`migrate dev` = create + apply (development). `migrate deploy` = apply existing ones only (CI/production).
`migrate reset` = drop everything, re-apply all, seed. Migrations are committed to Git like code.

**Idempotent seed.** Uses `upsert` so running it twice doesn't duplicate rows — important for scripts that
run in CI and on every developer machine.

**Natural vs surrogate keys.** We use a UUID surrogate key and keep GitHub's id as a unique column —
external ids can change meaning or format; your primary key never should.

## 3. What YOU run (Windows, PowerShell)

```powershell
cd C:\Users\ASUS\Desktop\synapse
```

### 3.1 Get the branch
```powershell
git status                        # should be clean
git branch --show-current         # expect: phase1/part2-database-model
```

### 3.2 Install (new deps: argon2, tsx) — also regenerates the Prisma client
```powershell
pnpm install
```

### 3.3 Reset the DB and generate the new `init` migration (one-time)
```powershell
pnpm db:up
pnpm --filter @repo/database exec prisma migrate reset --force --skip-seed   # wipe old tables + old migration history
pnpm db:migrate --name init                                                  # creates + applies prisma/migrations/<timestamp>_init
```
Why two steps: the database still had the old tables, so `migrate dev` wanted to ask "reset? y/n" — and it can't
show that prompt when run through pnpm, so it cancels (exit code 130). Resetting first avoids the question.
From now on `pnpm db:reset` works normally (rebuilds from migrations and seeds automatically).

### 3.4 Seed
```powershell
pnpm db:seed
```
Expect:
```
  ✔ OWNER  owner@synapse.test
  ✔ MEMBER member@synapse.test
  ✔ workspace "Synapse Demo" (synapse-demo)
```
Run it a **second time** — same output, no errors (that's idempotency).

### 3.5 Look at the data
```powershell
pnpm db:studio                    # opens http://localhost:5555 — browse users, workspaces, memberships
```
Check: passwords are long `$argon2id$...` strings, never plain text.

### 3.6 Tests + app
```powershell
pnpm test                         # expect: Tests: 21 passed
pnpm --filter api test:e2e        # expect: 1 passed
pnpm dev                          # then open http://localhost:4000/api/v1/health → database "up"
```

### 3.7 Try the repositories API in Swagger (http://localhost:4000/docs)
1. In Prisma Studio copy the `id` of the *Synapse Demo* workspace.
2. `POST /api/v1/repositories` with:
   ```json
   { "workspaceId": "<paste id>", "githubRepoId": "123", "owner": "acme", "name": "demo",
     "defaultBranch": "main", "visibility": "PRIVATE" }
   ```
   → 201, `fullName` = `acme/demo`.
3. Send the same body again → **409** (already connected).
4. `GET /api/v1/repositories?workspaceId=<id>` → your repo in `data`.
5. `GET /api/v1/repositories/not-a-uuid` → **400**.

### 3.8 Tell Claude it worked
Paste the output of 3.3 and 3.4. Claude then reviews the generated `migration.sql`
(it can read it in your folder) and commits it to the branch.

## 4. Troubleshooting

| Symptom | Fix |
|---|---|
| `db:migrate` exits with code 130 after "Drift detected" | It wanted a y/n prompt it can't show via pnpm → `pnpm --filter @repo/database exec prisma migrate reset --force` then run `db:migrate` again |
| `Cannot find module 'argon2'` when seeding | `pnpm install` again; argon2 ships a Windows prebuild |
| `tsx is not recognized` | `pnpm install` (tsx is a dev dependency of `@repo/database`) |
| Seed: `Unique constraint failed` | You edited seed data — run `pnpm db:reset` |
| API: `Unknown argument 'owner'…` type errors | Old Prisma client → `pnpm db:generate` |

## 5. Exit checklist

- [x] New schema + design doc
- [x] Old migrations removed
- [x] Idempotent seed
- [x] API compiles against the new schema; 21 tests
- [x] **You:** `init` migration generated and applied (`20261011180015_init`, reviewed by Claude)
- [x] **You:** seed runs twice cleanly
- [ ] **You:** Swagger checks in 3.7 pass
- [x] Claude reviews + commits the migration
- [ ] **You:** merge and push

## 6. Next — Part 3: email + password auth
Signup, login, refresh, logout, `/me`; argon2id; access token (15 min) + rotating refresh token in an
httpOnly cookie; reuse detection using `sessions.family_id`; login rate limiting; ~10 tests.

## 7. Migration review (`20261011180015_init`, 274 lines)

Checked against the schema: 7 enums · 10 tables · 21 indexes · 13 foreign keys — all as designed.
- ✅ Every customer table has a `workspace_id` FK with `ON DELETE CASCADE`.
- ✅ `users` deletion keeps scans/invitations (`SET NULL`), removes sessions/identities/memberships (`CASCADE`).
- ✅ `memberships (user_id, workspace_id)` unique index also serves "workspaces of a user" lookups (leading column).
- ℹ️ Timestamps are `TIMESTAMP(3)` (no time zone) — Prisma's default; Prisma always writes UTC, so this is safe.
  If raw SQL from other tools writes here later, we'd switch to `@db.Timestamptz(3)`.
- ℹ️ Invitations allow several pending rows for the same email; Part 4 will revoke the old one when re-inviting.
