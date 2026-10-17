# Phase 2 · PR 5 — Cleanup scan (dead code, duplicates, API calls)

**Branch:** `phase2/cleanup-scan`

Step 3 of the scan pipeline (`pipeline/cleanup.step.ts` → `pipeline/cleanup/analyse.ts`). Every
finding is computed from the deterministic graph, has a **confidence** and a plain-English
message with `path:line`, and is stored in `findings`.

## Dead code

| Finding                                         | Confidence |
| ----------------------------------------------- | ---------- |
| Non-exported function/class/constant never used | HIGH       |
| Private method never called                     | HIGH       |
| Unused non-exported interface/type              | MEDIUM     |
| Exported but never imported in this repo        | MEDIUM     |
| File nothing imports (reported once per file)   | MEDIUM     |
| Used / imported only by tests                   | LOW        |
| Public method with no callers                   | LOW        |

Never flagged (framework conventions):

- Next.js `app/**/page|layout|route|loading|error|not-found|…`, `pages/**`, `middleware`.
- Anything decorated (`@Controller`, `@Injectable`, `@Get`, `@Entity`, …), methods of decorated
  classes, lifecycle methods (`onModuleInit`, `canActivate`, `render`, `componentDidMount`, …).
- Methods of classes that extend/implement something (may be called through the parent type).
- Entry points: `main`/`server` files, `scripts/`, `bin/`, seeds, package.json `main`/`module`/
  `bin`/`exports` (including `./*` wildcards), and everything a package re-publishes from its
  entry through barrels (`export * from`).
- Tests, stories, fixtures, `*.config.*`, `.d.ts`.

Usage from test files doesn't count as production use; it turns a finding into "only used in tests".

## Duplicates

- Each function/method gets a **fingerprint** at parse time: its body as a stream of syntax kinds
  with local names and literals erased but **callee and property names kept** (so `sendEmail()`
  and `deleteUser()` don't match just because they look alike).
- **Exact** (same hash, ≥ 40 tokens) → HIGH, similarity 1.0.
- **Near** (≥ 60 tokens): MinHash (64 hashes, 16 bands × 4) over 5-token shingles, verified with
  exact Jaccard ≥ 0.85 → MEDIUM. The later copy points at the earlier one (`relatedSymbolId`).
- `code_symbols.fingerprint` / `token_count` are now filled.

## Wasteful API / database calls (static heuristics)

- `fetch`/`axios`/`got`/`ky`/`http.get`… or Prisma/knex/db calls **inside a loop or an iterating
  callback** (`for`, `while`, `.map`, `.forEach`, …) → MEDIUM "N+1".
- The **same call with the same arguments** twice in one function → LOW.
- Skipped in tests, scripts and seeds. Runtime-level detection comes with observability later.

## Caps

At most 300 findings per type per scan, highest confidence first.

## Tried on real repos

| Repository                         | Dead code | Duplicates | API calls | Time   |
| ---------------------------------- | --------- | ---------- | --------- | ------ |
| Synapse (this repo)                | 2 MEDIUM (2 unused shadcn exports) | 0 | 2 (upsert in a loop in `connect`) | 30 ms |
| shadcn-ui/taxonomy                 | 31 (unused ui components, a disabled route) | 6 exact | 0 | 30 ms |
| lujakob/nestjs-realworld-example-app | 2 | 0 | 0 | 30 ms |
| nestjs/nest (a framework library)  | 2 HIGH, 91 MEDIUM, 202 LOW | 42 + 15 | 1 | 130 ms |

## Code & tests

- `graph/fingerprint.ts`, `graph/api-calls.ts`, `cleanup/paths.ts`, `cleanup/analyse.ts`,
  `cleanup.step.ts`; the parser also resolves `new Foo().bar()` and locals typed as a class.
- Unit: `fingerprint.spec.ts`, `api-calls.spec.ts`, `analyse.spec.ts`.
- E2E: `scan-pipeline.e2e-spec.ts` now also runs the cleanup step against Postgres.
