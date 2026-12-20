# Changelog

What shipped, newest first. Each line links to its pull request.

## 2026-12-20

- Open-source prep: new README (retrieval design, MCP tools, internal evaluations), API README, AGPL-3.0 license, gitleaks config

## 2026-12-17

- Bug-report benchmark: 190 frozen test cases (5 repos) and a 65-case dev set; local code embeddings and a callers signal evaluated behind flags, off by default (#158)

## 2026-12-11

- Cleanup tab never drops sure findings on repos with more than 500 findings (#152)

## 2026-12-08

- `why` shows when each decision was made and warns when its lines changed after it (#150)
- Cleanup: exports and public methods of published npm packages count as public API, not dead code (#150)
- Cleanup: versioned migration scripts and generated SDK clients are skipped in duplicate detection (#150)
- Never Twice: warns when a PR brings back a mistake an earlier PR fixed; off by default (#147)

## 2026-11-03

- Ask on public repo pages answers more kinds of question: explain a flow step by step, which tests cover something, unused code, and recent changes

## 2026-10-27

- Public repo pages: Back and reload keep your place; routes, middleware and config found in answers; favicon for Google (#82)
- Public repo pages at `/github`: paste any public repo, no signup (#81)
- API for public repos: scan and explore any public GitHub repo with a read-only token (#80)
- Python cleanup: fewer false positives found on real repos (#79)
- SEO: titles, structured data, `/guides` pages and sitemap (#78)
- Cleanup findings fixes, batched commit sync (#77)
- Python support: code graph, briefs and cleanup for `.py` files (#76)

## 2026-10-26

- Signed-in users skip the login page; GitHub button resets after Back (#75)
- Freshness: say when a branch is behind or has diverged from main (#74)
- Security policy (SECURITY.md) (#73)
- Dependency updates (#72)

## 2026-10-25

- Changelog for 23 Oct (#71)

## 2026-10-24

- README: architecture with background jobs and MCP clients (#70)

## 2026-10-23

- README: current status, MCP clients, supported languages (#68)
- Changelog filled in for 18–21 Oct (#69)

## 2026-10-21

- Sentry ignores errors thrown by browser extensions (#67)

## 2026-10-20

- MCP: repo commands for any top-level package; watch scripts hidden; `find_existing` skips test code (#66)
- MCP: find code by what it says (comments and strings), learn from commit history, repo commands in `repo_map` (#65)
- MCP: sharper briefs from dogfooding: file-name matches, map-ordered tests, quieter `repo_map` (#64)

## 2026-10-19

- Synapse logo at the top of every email (#63)
- Customer-ready basics: language notice, emails, error tracking, admin numbers, account deletion (#62)
- Razorpay: trim pasted keys, log the mode at startup (#61)
- Razorpay webhook, pricing copy, public `/docs` page (#60)
- Signed-in pricing goes to checkout; dependency updates (#59)
- Open sign-ups (#57)
- Pro plan for individuals (#56)
- Razorpay checkout for plan upgrades (#55)
- Plans, usage limits and a pricing page (#53, #54)

## 2026-10-18

- Terms of service and privacy policy (#52)
- MCP edit map: directions, not content (#51)
- Brief quality fixes: matches, tests list, patterns, build entry (#47–#50)
- Smarter file-finding: task translation, history, confidence (#46)
- Sharper briefs for new tasks; benchmark retries (#41–#45)
- Sign in with Synapse for MCP clients (OAuth) (#40)
