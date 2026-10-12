# Phase 1 · Part 6 — CI & quality (notes)

> Branch: `phase1/part6-ci-quality` → merged through a **pull request** (the new workflow)
> Status: ✅ CI pipeline simulated in sandbox (fresh clone, frozen lockfile, all green) · ⏳ first real run on GitHub

## 1. What we added

| File | Purpose |
|---|---|
| `.github/workflows/ci.yml` | GitHub Actions: two jobs on every PR and every push to `main` |
| `.github/dependabot.yml` | Weekly dependency-update PRs (npm + GitHub Actions), grouped minor/patch |
| `.github/pull_request_template.md` | Every PR gets What / Why / How to test / checklist |
| `apps/api/tsconfig.json` | **`strict: true`** (+ `noImplicitOverride`) — the code already passed: 0 errors |
| `package.json` | `packageManager: pnpm@9.15.9` — same pnpm on your laptop, CI and teammates |
| `README.md` | CI badge + CI section |

### The two CI jobs
| Job | Steps | Time (approx.) |
|---|---|---|
| **checks** | checkout → pnpm + Node 22 (cached) → `pnpm install --frozen-lockfile` → lint → type-check → unit tests → build | 2–3 min |
| **e2e** | same setup + a throwaway **PostgreSQL 16** service → `pnpm db:deploy` → `pnpm --filter api test:e2e` | 2–3 min |

They run **in parallel**. GitHub App secrets are intentionally *not* in CI, so GitHub routes return 503 and the
webhook e2e skips itself; everything else (health, auth, workspaces/isolation) runs against a real database.

## 2. Concepts (interview-ready)

**CI (continuous integration).** Every change is built and tested automatically on a clean machine before it
can be merged. It catches "works on my laptop" problems (like the Windows `node_modules` Jest issue in Part 1).

**`--frozen-lockfile`.** CI installs exactly what `pnpm-lock.yaml` says and fails if `package.json` and the
lockfile disagree — so CI tests the same dependency versions you run locally.

**Service containers.** GitHub starts Postgres next to the job with a health check; tests use a real database
that's thrown away afterwards. No shared test DB, no leftover data.

**Branch protection.** `main` only changes through pull requests whose required checks are green. The rule is
enforced by GitHub, not by discipline.

**Concurrency / cancel-in-progress.** Pushing again to the same branch cancels the outdated run — faster
feedback, fewer wasted minutes.

**Least-privilege token.** `permissions: contents: read` — the workflow's GitHub token can only read the repo.

**Strict TypeScript.** `strict` turns on `noImplicitAny`, `strictNullChecks`, `strictFunctionTypes`, etc.
Bugs like "might be undefined" become compile errors instead of runtime crashes.

**Dependabot.** Outdated or vulnerable dependencies arrive as PRs, and CI tells you if the update breaks anything.

## 3. What YOU do (once) — the new pull-request workflow

### 3.1 Push the branch and open a pull request
```powershell
cd C:\Users\ASUS\Desktop\synapse
git branch --show-current                 # expect: phase1/part6-ci-quality
pnpm install                              # pnpm may switch itself to 9.15.9 — that's expected
git push -u origin phase1/part6-ci-quality
```
GitHub prints a link like `https://github.com/Aadeshjain25/Synapse/pull/new/phase1/part6-ci-quality` → open it →
**Create pull request** (the template fills the description).

### 3.2 Watch CI
On the PR page you'll see **CI / checks** and **CI / e2e** running (yellow dot) → both turn ✅ in ~3 min.
Click **Details** to see each step's log. Also check the **Actions** tab of the repo.

### 3.3 Turn on branch protection
GitHub → repo **Settings → Branches → Add branch ruleset** (or *Add classic branch protection rule*):
- Branch name pattern / target: `main`
- ✅ **Require a pull request before merging** (approvals: 0 — you're solo)
- ✅ **Require status checks to pass** → add **`checks (lint · types · unit tests · build)`** and **`e2e (real PostgreSQL)`**
  (they appear in the search box after CI has run once)
- ✅ **Block force pushes**
- Save.

> **If GitHub says branch protection isn't available for private repositories on your plan:** that's a GitHub
> plan limit. Options: (a) **GitHub Student Developer Pack** (free with your VIT email) includes GitHub Pro,
> which unlocks it; (b) make the repo public later; (c) for now, just follow the rule "merge only when CI is green".

### 3.4 Merge and update your laptop
On the PR page: **Merge pull request** → **Confirm** → (optional) **Delete branch**. Then:
```powershell
git checkout main
git pull
```

### From now on, every part works like this
1. Claude builds on a branch and commits.
2. You run tests locally (as before), then `git push -u origin <branch>` and open a PR.
3. CI goes green → you merge on GitHub → `git checkout main && git pull`.

## 4. Troubleshooting
| Symptom | Fix |
|---|---|
| CI fails at *Install* with `ERR_PNPM_OUTDATED_LOCKFILE` | `package.json` changed without the lockfile → run `pnpm install` locally, commit `pnpm-lock.yaml` |
| e2e fails `Config validation error` | A new required env var was added — add a test value to the `e2e` job's `env:` |
| Status checks don't appear in branch protection | CI must have run at least once on a PR first |
| Unit tests slow on Windows (~15 s) but 3 s in CI | Windows Defender scans `node_modules`; optional: add the project folder to Defender exclusions |
| `pnpm install` on Windows: `EPERM: operation not permitted, rename ... query_engine-windows.dll.node` | `pnpm dev` / Prisma Studio is holding the Prisma engine. Stop them (Ctrl+C), or `taskkill /F /IM node.exe`, then rerun `pnpm install` |
| GitGuardian flags a "Generic Password" in `ci.yml` | Never commit literal credentials, even test ones. CI uses trust auth for its throwaway Postgres and generates `JWT_ACCESS_SECRET` per run with `openssl rand` |

## 5. Exit checklist
- [x] CI workflow (checks + e2e with Postgres), Dependabot, PR template
- [x] Strict TypeScript, 0 errors; pnpm version pinned
- [x] CI simulated from a fresh clone with the frozen lockfile — lint, types, 98 tests, build green
- [x] **You:** PR #1 opened — checks, e2e and GitGuardian all ✅
- [x] **You:** branch protection — plan-limited on a free private repo; enable after GitHub Pro (Student Pack)
- [x] **You:** PR #1 merged, local `main` pulled

## 6. Next — Part 7: UI & docs
Next.js screens: login (email + GitHub), workspace switcher, members & invites, Connect GitHub, repository list
with status; README architecture diagram, ADRs, and the 60-second demo recording.
