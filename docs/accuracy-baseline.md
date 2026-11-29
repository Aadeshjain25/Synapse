# Accuracy baseline (25 Nov 2026)

How often `plan_change`'s ranking puts the right file at the top, measured on
real past commits: the commit subject is the task, the source files it changed
are the answer, and the code graph is rebuilt at the commit before it (history
after that point is hidden). No database, no LLM.

Run it: `pnpm --filter api eval:accuracy -- <repo-dir>[=name] ... --per-repo 100 --out report.json`

| Repo | Cases | Hit@1 | Hit@3 | Hit@5 | Recall@5 | MRR |
|---|---|---|---|---|---|---|
| synapse | 62 | 41.9% | 59.7% | 66.1% | 36.6% | 0.515 |
| pallets/flask | 100 | 51% | 72% | 77% | 69.7% | 0.628 |
| expressjs/express | 100 | 61% | 79% | 86% | 82% | 0.715 |
| fastapi/fastapi | 100 | 24% | 87% | 89% | 81.3% | 0.558 |
| **All** | **363** | **44.6%** | **75.8%** | **80.7%** | **70.5%** | **0.612** |

Hit@k: a right file is in the top k. Recall@5: share of the right files found
in the top 5. MRR: average of 1 / rank of the first right file.

## What the misses have in common (first read)

- **Web vs API mix-ups**: UI tasks ("landing", "Start free goes to sign-up",
  "terms page") rank API services above the page or component.
- **Page text**: legal and marketing pages are found by what they *say*, but
  page copy (JSX text) isn't searchable yet.
- **Multi-file changes**: low Recall@5 on Synapse; co-changed partners
  (page + footer + sitemap) aren't pulled in.
- **FastAPI Hit@1 24% vs Hit@3 87%**: the right file is near the top but not
  first; ordering signals need tuning.

Caveat: commit subjects are noisy; a hand-checked subset will give the number
to quote publicly.

## Round 1 (25 Nov 2026): wider repo set, fairer scoring, first fixes

Repos: synapse, flask, express, fastapi, full-stack-fastapi-template (SaaS
template), vercel/commerce (Next.js store), requests, httpx, click: 697 cases.
Scoring now ignores files a commit created (they can't be found before they
exist) and skips release, dependency, typo and CI commits (incl. gitmoji).

| | Hit@1 | Hit@3 | Hit@5 | Recall@5 | MRR |
|---|---|---|---|---|---|
| Before | 52.4% | 69.9% | 77.0% | 66.3% | 0.625 |
| After round 1 | 52.8% | 70.4% | 77.3% | 66.8% | 0.630 |

Changes (all framework-agnostic):
- Folder roles: docs and doc samples, examples/demos/benchmarks, scripts and
  CI, generated code and migration history rank lower unless the task is
  about them.
- Web vs server routing from how the task is phrased.
- JSX text (visible UI copy) is now searchable.

What the numbers taught us:
- The right file is somewhere in the candidate lists 92% of the time, but in
  the top 3 only ~70%: ordering, not finding, is the gap.
- Re-weighting the fused lists (grid search, held-out half) gave nothing; a
  learned re-ranker on today's features gave only +1–2 points. The next jumps
  need new signals (the agent's working context, function-level matches),
  not more tuning.

## Next (planned)

1. Agent working context: branch diff, open files, error text.
2. Function-level matching: best symbol match, exact lines.
3. Anchor and expand: imports, callers, co-change.
4. A hand-checked clean set of ~50 tasks.
5. Per-repo learned weights.

## Mistake eval baseline (27 Nov 2026, work in progress)

Would a done-check catch the files a change forgot? Mined from git history
of nest, vite, excalidraw, fastapi, commerce, express and this repo (no LLM).

| Case type | Cases | Caught in top 5 | Caught in top 10 |
|---|---|---|---|
| Planted (real commit, caller edits removed) | 280 | 72.1% | 79.6% |
| Real bugs traced with SZZ (fix → cause) | 173 | 25.4% | 40.5% |

- About 85% of traced bugs were fixed inside files the original change
  already touched: most mistakes are in the changed code itself, not in a
  forgotten file.
- Top reason a forgotten file was missed: it uses the changed name, but the
  graph didn't link it (161 of 385 misses).

Note on the numbers above: the planted and SZZ cases were mined with simple
commit-subject rules, so some "bugs" are refactors or follow-ups rather than
real defects, and some "causes" are only the last commit to touch the line.
Treat 25.4% / 40.5% as a noisy lower-bound read of the forgotten-file check,
not a quotable figure. That test also asks a narrower question than the one
below: it looks only for *files the change forgot*, while ~85% of traced bugs
sit in the changed code itself.

## Re-read check (28 Nov 2026): which changed functions to look at again

`check_change` lists the changed functions most worth a second look (most
rewritten first, then most called, then most fixed before). Real bugs (SZZ):
a fix commit is traced with `git blame` to the commit that wrote the lines it
fixed; the functions that commit changed are the candidates and the ones the
fix rewrote are the answer. Only changes touching 2+ functions count.

```
pnpm --filter api eval:locate -- <nest> <vite> <excalidraw> <commerce> <express> <synapse> --per-repo 30
```

Repos (full clones): nestjs/nest, vitejs/vite, excalidraw/excalidraw,
vercel/commerce, expressjs/express, this repo. 30 bugs each, 180 in all.

| Repo | Cases | Median fns changed | Random top 3 | Biggest edit top 3 | Synapse top 3 | Synapse top 1 | Biggest edit top 1 |
|---|---|---|---|---|---|---|---|
| nest | 30 | 4.5 | 66.7% | 76.7% | 76.7% | 56.7% | 60.0% |
| vite | 30 | 9 | 56.6% | 80.0% | 80.0% | 56.7% | 56.7% |
| excalidraw | 30 | 31 | 31.2% | 60.0% | 56.7% | 20.0% | 26.7% |
| commerce | 30 | 5.5 | 62.7% | 83.3% | 83.3% | 63.3% | 56.7% |
| express | 30 | 4 | 60.9% | 90.0% | 90.0% | 66.7% | 66.7% |
| synapse | 30 | 43 | 23.4% | 70.0% | 70.0% | 33.3% | 40.0% |
| **All** | **180** | **11.5** | **50.2%** | **76.7%** | **76.1%** | **49.4%** | **51.1%** |

Random top 3 is the exact chance that 3 functions picked at random include a
right one (per case, then averaged), not a simulation.

What this says:
- Pointing at 3 functions beats chance clearly: 76% vs 50%.
- **All of that gain comes from edit size.** Sorting by lines rewritten
  matches the full ranking (76.7% vs 76.1%) and is slightly better at top 1.
  Callers and past fixes add nothing measurable here yet.
- So the honest claim is "the 3 most-rewritten functions hold the bug 3 times
  in 4, vs 1 in 2 by chance", and it is a heuristic any tool can copy. It is
  not yet evidence for the code graph or history.
- The 78% quoted in commit 5db3c3d is this same measurement (76.1% here; the
  repo heads have moved since).

Next: find a signal that beats biggest-edit on this set (call-shape changes,
fixed-before at function level, error-handling edits) or drop the extra
ranking terms. 180 cases is small; differences under ~5 points are noise.

## Issue → code (bug reports)

Can Ask point at the fix from the bug report alone? Cases are closed issues
whose fix commit says "Fixes #N" (squash-merged PRs keep it), the report as
the question, and the lines that commit changed as the answer. The graph is
rebuilt at the fix's parent. Engine only: no AI step, so "named function →
definition" isn't measured here.

    pnpm --filter api eval:issues:fetch -- <clone> <owner/name> --out cases.json
    pnpm --filter api eval:issues -- <clone> cases.json

hoppscotch, 26 bug reports (generated `.d.ts` files dropped from the fixes):

| | Synapse | Random |
|---|---|---|
| file@1 | 7.7% | 1.4% |
| file@3 | 26.9% | 4.2% |
| file@5 | 42.3% | |
| function@3 (a function Ask shows the model contains the fix) | 19.2% | |

Focus inside a long function, as if the answer named the fixed one (36
functions over 30 lines that a fix changed): the shown range hits the
changed lines 94.4% focused on the report's words vs 88.9% for the first 30
lines, at the same size (~29 lines). At ~16 lines: 63.9% vs 55.6%. That's
2 of 36: suggestive, not proof.

What this says: from a raw report, the engine finds the fixed file in its
top 3 about a quarter of the time, six times chance but far from good.
Reports describe symptoms ("PWA starts to a 404 page"), not code words, and
many cases are 2019–2022 code. One repo, 26 cases: treat as a baseline to
move, not a claim.
