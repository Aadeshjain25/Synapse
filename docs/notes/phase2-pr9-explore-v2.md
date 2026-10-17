# Phase 2 · PR 9 · Explore v2: receipts, blast radius, a calmer file story

Feedback on PR 8 from the first real repository:

1. "Why is it asking to add a GitHub account if I already did?"
2. "After scanning, the why didn't come."
3. "It looks hectic. Where are the receipts?"
4. "Used by is compact and shows nothing."

## What changed

### 1. GitHub connection is clear

- Once an installation exists, the header shows only **Add repositories**.
- The bar under it reads **Connected GitHub: `<account>`**, with a small
  "Add another account or org" link for admins.

### 2. The why shows up

- **Root cause:** a PR's decision was linked to its 15 biggest changed files
  only. Big PRs (Phase 1 was a few large ones) never linked smaller files such
  as `auth.service.ts`. The incremental watermark also meant better rules
  never re-ran on old PRs.
- **Fix:** `MAX_LINKS` 15 → 200, so every changed file is linked.
- **Fix:** the **Sync history** button now does a full re-sync
  (`history-sync` job with `full: true`, no `since` watermark).
- **Fix:** a re-sync refreshes **suggested** decisions (summary, rationale,
  links). **Confirmed** and **rejected** decisions are never touched.
- **Fallback:** if a file has no decision yet, the story shows "in the PR's
  own words". That is the Why/Motivation/Context section of each PR that
  changed it, or its first real paragraph (`excerpt` on PR summaries).

### 3. Receipts

- New endpoint `GET …/explore/source?path=` returns a file's lines at the
  scanned commit, read live from GitHub through the installation token.
  - Code is **never stored**: there is a 100-entry in-memory cache keyed by
    `sha:path`.
  - The path must exist in the latest scan, so arbitrary paths and traversal
    get a 404.
  - Output is capped at 5,000 lines. GitHub errors return 502.
- New `<CodeReceipt>` component: the exact lines with numbers, the cited range
  highlighted, light syntax tint and a GitHub link pinned to the commit.
- Receipts appear under every decision, on each blast-radius call site, on
  each cleanup finding (both copies for duplicates), and in the Code tab.

### 4. A calmer file story

- **Header:** path (folder muted, file bold) plus four stat tiles: lines,
  files that depend on it, PRs that changed it, cleanup findings.
- **Tabs:** Overview · Code · Blast radius · History.
  - **Overview:** why (decisions with receipts), who knows this, cleanup, and
    a one-line link to the blast radius.
  - **Code:** a symbol list, then the selected symbol's code.
  - **Blast radius:** "What breaks if you change this". There is one card per
    caller file with a call count. Each call `Caller → target · L42` expands
    to its code. "Depends on" is collapsible.
  - **History:** a PR timeline with each PR's own words.
- **Findings:** collapsed to one line (short title, symbol, location,
  confidence). Expanding one shows the full explanation and the code.

### API shape changes

- `FileStory.usedBy` is now `{ path, calls: { symbol, target, line, kind }[] }[]`
  (grouped, at most 30 files). New field `usedByPlaces` = total call sites.
- `Finding.reason` (e.g. `call_in_loop`, `unused_export`).
- `PullRequestSummary.excerpt`.

## After merging

1. Wait for Render and Vercel to go green.
2. Open the repository and click **Sync history** once. This full re-sync
   re-links old PRs to every file they touched.
3. Open a file, e.g. `apps/api/src/modules/auth/auth.service.ts`.

## Tests

- API e2e: grouped `usedBy`, PR excerpt, source endpoint (path encoding,
  cache, 404 on traversal and other workspaces), and full re-sync refreshing
  suggested decisions while keeping a confirmed one.
- Web: lint, types, vitest, `next build`.
