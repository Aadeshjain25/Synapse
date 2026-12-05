# Review engine benchmark log

Martian offline set, 48 PRs. Judge: gemini-3.1-flash-lite, the same judge for
every tool. This is not the official leaderboard judge.

| Version | F1 | Precision | Recall | Comments/PR | Notes |
|---|---|---|---|---|---|
| Qodo-extended-v2 | 0.57 | 0.61 | 0.54 | 3.0 | reference |
| Gemini-v2 | 0.45 | 0.40 | 0.51 | 4.3 | reference |
| Copilot-v2 | 0.44 | 0.35 | 0.60 | 5.9 | reference |
| CodeRabbit | 0.40 | 0.31 | 0.56 | 6.3 | reference |
| Synapse v0 | 0.22 | 0.23 | 0.21 | 3.1 | plain diff review |
| Synapse v1 | 0.24 | 0.26 | 0.23 | 3.1 | context + checklist + verify |
| Synapse v5 | 0.26 | 0.44 | 0.19 | 1.5 | full engine, 3.5 Flash-Lite |
| v5, verifier off | 0.28 | 0.30 | 0.27 | 3.1 | |
| v5, per-file off | 0.14 | 0.50 | 0.08 | 0.6 | whole-PR call is worse |
| Synapse v6 | 0.22 | 0.42 | 0.14 | 1.2 | recall prompt: worse, not merged |

## Findings
- The finder returned [] in 637 of 840 cached calls. Recall is the bottleneck.
- Precision is fine (0.44). The verifier cuts too much, but the finder is the main limit.
- Next: a stronger finder model pilot (10 PRs, gemini-3.5-flash).


## Research conclusion (Dec 2026)
- Leaders (CodeRabbit, Greptile, Qodo) use strong models to find bugs and cheap models for the rest.
- They verify findings with checks against the code (grep, ast-grep), not with a second LLM opinion.
- Next: multiple finder runs plus a merge call, a stronger finder model, and code-graph checks instead of the LLM verifier.
