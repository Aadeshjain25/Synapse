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
