# Phase 2 · PR 3 — Repository fetch

**Branch:** `phase2/repo-fetch`

The first pipeline step. A scan now:

1. **Pins the branch to a commit**: `GET /repos/{owner}/{repo}/branches/{branch}` with the
   installation token, so every later step sees the same code.
2. **Downloads that commit's tarball**: `GET /repos/{owner}/{repo}/tarball/{sha}` (GitHub
   redirects to a signed codeload URL). Read-only; the token never leaves memory.
3. **Extracts it in memory** (`pipeline/archive.ts`): nothing touches disk, so there is no
   path-traversal or symlink risk. The `<owner>-<repo>-<sha>/` wrapper is stripped, `..` paths
   are rejected, only regular files are read.
4. **Records `source_files`**: path, language, LOC (non-blank lines), size, SHA-256. File
   contents stay in memory for the parser and are never stored.

## What's kept / skipped

- Kept: files with a known language (`pipeline/languages.ts`), plus `tsconfig.json`,
  `jsconfig.json` and `package.json` (for import resolution in PR 4).
- Skipped: `node_modules`, `dist`, `build`, `.next`, `coverage`, `vendor`, … ; `*.min.js`, source
  maps; binary files (NUL bytes); files over 512 KB (counted in `stats.skippedLargeFiles`).

## Private-beta limits (free-tier memory)

| Limit                   | Value  | When hit                                   |
| ----------------------- | ------ | ------------------------------------------ |
| Download (compressed)   | 150 MB | scan fails with a readable message         |
| Source files            | 5,000  | scan fails with a readable message         |
| Total source            | 50 MB  | scan fails with a readable message         |
| Single file             | 512 KB | file skipped, counted                      |

Tested on a real tarball (nestjs/nest: 2,165 files, ~160 MB RSS).

## Errors users see

No GitHub App installation, suspended installation, repo/branch not found (404), GitHub rate
limit (403/429), over the limits. Anything else shows a generic message; details go to logs.

## Code

- `GithubApiModule` (the REST client on its own, so `ScansModule` can use it without a cycle).
- `GithubApiService.getBranchHeadSha()`, `downloadTarball()`.
- `pipeline/archive.ts`, `pipeline/languages.ts`, `pipeline/fetch-repository.step.ts`.
- Tests: `archive.spec.ts` (real tarballs built in the test), `fetch-repository.step.spec.ts`,
  GitHub client tests for the two new calls.
