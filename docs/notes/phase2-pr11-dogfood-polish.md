# Phase 2 · PR 11 · Dogfooding fixes and polish

We ran Synapse's cleanup scan on Synapse. It found 7 issues. All 7 were real.

## Cleanup findings: fixed

| Finding                                       | What it was                                                                | Fix                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| N+1 `GithubInstallationsService.connect` (×2) | One upsert and one scan insert per selected repository, awaited one by one | All upserts in one `$transaction` batch, then one `createManyAndReturn` for the scans          |
| N+1 `HistorySyncService.processPull`          | One upsert per linked issue, plus a link insert each                       | Fetch the issues in parallel, upsert them in one batch, insert the links with one `createMany` |
| N+1 `HistorySyncService.saveDecisions` (×2)   | One transaction per refreshed decision, one insert per new decision        | Plan first, then one transaction for every write                                               |
| `DialogClose` never imported                  | Unused UI export                                                           | Removed                                                                                        |
| `DropdownMenuGroup` never imported            | Unused UI export                                                           | Removed                                                                                        |

**Detector improvement:** `prisma.$transaction([...items.map(...)])` sends the queries as one batch, so it is no longer reported as an N+1. A `$transaction` _inside_ a loop still is. There is a unit test for both cases.

**After this PR:** the cleanup scan on our repo reports 0 findings.

## Never feel stuck

- **Top progress bar** on every internal navigation. Login and signup start it explicitly.
- **Opening a file is instant:** the URL updates without a server round trip, the file is revealed in the tree, and the pane shows "Loading <file>…".
- **Hovering a file** in the tree starts loading its story early.
- **Slow server note:** after 4 seconds of waiting (sign in, sign up, app loader, file story), a line explains that the server is waking up. On Render's free tier the first request after idle can take up to a minute.
- **GitHub button:** shows "Opening GitHub…" after the click.

## Look

- **App backdrop:** the landing page's atmosphere (soft glows, faint dot grid, grain), toned down, fixed behind every app and auth page. No more flat black.
- **Login and signup:** the right half is now a real showcase. It has the headline, an example "why this code exists" card with a code receipt, and three value points.
- **Sidebar:** translucent with blur.
