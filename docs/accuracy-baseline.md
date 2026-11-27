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
