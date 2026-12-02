import type { FileReviewInput } from './context';
import type { ReviewFinding } from './types';

export interface PrInfo {
  title: string;
  body?: string;
  /** Every changed path, so the model knows what else moved. */
  files: string[];
  /** .synapse.yml team rules. */
  rules?: string[];
  /** Things this repo's team said not to flag (👎 feedback, .synapse.yml). */
  dontFlag?: string[];
}

const header = (pr: PrInfo) => `PR title: ${pr.title}
${pr.body ? `PR description (may be wrong; trust the code): ${pr.body.replace(/\s+/g, ' ').slice(0, 1200)}\n` : ''}Files changed in this PR: ${pr.files.slice(0, 60).join(', ')}${pr.files.length > 60 ? ` (+${pr.files.length - 60} more)` : ''}
${pr.rules?.length ? `\nTeam rules for this repository (flag violations):\n${pr.rules.map((r) => `- ${r}`).join('\n')}\n` : ''}${
  pr.dontFlag?.length
    ? `\nThis team does NOT want comments like these (do not report them):\n${pr.dontFlag
        .slice(0, 15)
        .map((r) => `- ${r.slice(0, 200)}`)
        .join('\n')}\n`
    : ''
}`;

const OUTPUT = (
  max: number,
) => `Report at most ${max} issues, most severe first. Fewer is fine; [] if nothing is wrong.
Each issue must:
- point at a line in the NEW code that this PR added or changed ("line" is that line's number from the diff, a number) (a "+" line in the diff, or inside a changed function),
- quote that line exactly as it appears (the code only, without the line number or the +),
- state the concrete failure: which input or situation breaks, and what happens then.
Do not report style, naming, formatting, missing docs/tests, or "consider adding …" ideas.
Do not report something the code handles elsewhere in what you were shown.

Respond with ONLY a JSON array:
[{"line": 123, "quote": "exact code of that line", "issue": "what breaks, when, and the impact", "severity": "high|medium|low", "category": "logic|null|async|errors|security|contract|performance|data", "suggestion": "replacement code for the quoted line, only if the fix is 1-3 lines; else omit"}]`;

const FINDER_CHECKLIST = `Go through every changed line and changed function and check:
- Logic: inverted or wrong condition, wrong variable or field, off-by-one, wrong operator or comparison, missing case or branch, copy-paste slip, wrong default, wrong unit.
- Null/undefined: a value that can be missing (lookup, optional field, failed parse, empty list) used without a check.
- Async: missing await, async callback in forEach/map, unhandled promise, race on shared state, wrong ordering.
- Errors: swallowed exception, wrong error type or status, cleanup skipped on failure, error path returning success.
- Security: missing permission or ownership check, injection (SQL, HTML, shell, path), secrets or private data leaked, unsafe input trusted.
- Broken contracts: a changed signature, return value, field, type, config key, enum value or behavior that callers (shown below) or other files still use the old way.
- Performance: query or network call inside a loop, unbounded work or memory, missing pagination.
- Data: wrong data written, data lost, wrong translation/locale text, wrong constant.`;

export function finderPrompt(
  pr: PrInfo,
  file: FileReviewInput,
  max: number,
): string {
  return `You are a senior engineer reviewing one file of a pull request. Find real bugs the PR introduces.

${header(pr)}
${FINDER_CHECKLIST}
${file.notes.length ? `\nHistory notes:\n${file.notes.map((n) => `- ${n}`).join('\n')}\n` : ''}
## File: ${file.path}${file.diff.status !== 'modified' ? ` (${file.diff.status})` : ''}
Diff (new-file line numbers; "+" added, "-" removed):
${file.diffView.slice(0, 60_000)}

${file.context ? `## Context\n${file.context}\n` : ''}
${OUTPUT(max)}`;
}

const SECURITY_CHECKLIST = `Security checklist (this file handles auth, permissions, tokens, payments or SQL):
- Authorization: is every changed endpoint/action checking that THIS user may act on THIS object (ownership, team, role)? Was a check removed, weakened, or moved after the side effect?
- Authentication: tokens/sessions validated, expiry checked, signature verified, constant-time compare for secrets?
- Injection: user input reaching SQL/ORM raw queries, HTML (XSS), shell, file paths, redirects, regexes, deserialization.
- Data exposure: secrets, tokens, passwords, PII returned, logged or sent to the client; wrong tenant's data returned.
- Money/limits: amounts, currencies, refunds, quotas computed or trusted from the client; idempotency.
- Crypto: weak or hard-coded keys, predictable randomness, disabled verification.`;

const CONCURRENCY_CHECKLIST = `Concurrency checklist (this file is async-heavy: promises, locks, workers, queues):
- Missing await / fire-and-forget promise whose error or result is lost; async callback in forEach/map.
- Check-then-act races (read, decide, write) without a lock, transaction, unique constraint or atomic op.
- Shared mutable state (module/global/static fields, caches, maps) touched by concurrent requests or goroutines/threads without synchronization.
- Locks: not released on error, wrong lock, lock held across await/IO, lock ordering deadlocks, double unlock.
- Goroutines/threads/workers: leaked, unbounded, closing over loop variables, channels never closed or read.
- Retries/queues: non-idempotent work retried, job enqueued before the transaction commits, ordering assumptions.
- Timeouts and cancellation ignored.`;

export function specialistPrompt(
  kind: 'security' | 'concurrency',
  pr: PrInfo,
  file: FileReviewInput,
  max: number,
): string {
  return `You are a ${kind === 'security' ? 'security' : 'concurrency'} specialist reviewing one file of a pull request. Find only ${kind} bugs this PR introduces.

${header(pr)}
${kind === 'security' ? SECURITY_CHECKLIST : CONCURRENCY_CHECKLIST}

## File: ${file.path}
Diff (new-file line numbers; "+" added, "-" removed):
${file.diffView.slice(0, 60_000)}

${file.context ? `## Context\n${file.context}\n` : ''}
${OUTPUT(max)}`;
}

/** REVIEW_PER_FILE off: one finder call over the whole PR (like v1). */
export function wholePrPrompt(
  pr: PrInfo,
  files: FileReviewInput[],
  max: number,
  charBudget = 200_000,
): string {
  let used = 0;
  const parts: string[] = [];
  for (const f of files) {
    const part = `## File: ${f.path}\n${f.diffView}\n${f.context ? `### Context\n${f.context}\n` : ''}${f.notes.length ? `History: ${f.notes.join(' ')}\n` : ''}`;
    if (used + part.length > charBudget) {
      parts.push(
        `## File: ${f.path}\n${f.diffView.slice(0, Math.max(0, charBudget - used))}`,
      );
      break;
    }
    parts.push(part);
    used += part.length;
  }
  return `You are a senior engineer reviewing a pull request. Find real bugs the PR introduces.

${header(pr)}
${FINDER_CHECKLIST}

${parts.join('\n')}

${OUTPUT(max).replace('[{"line"', '[{"file": "path", "line"')}`;
}

export function verifierPrompt(
  pr: PrInfo,
  files: FileReviewInput[],
  candidates: ReviewFinding[],
  charBudget = 150_000,
): string {
  const involved = new Set(candidates.map((c) => c.file));
  let used = 0;
  const views: string[] = [];
  for (const f of files) {
    if (!involved.has(f.path)) continue;
    const view = `## ${f.path}\n${f.diffView}`;
    const room = charBudget - used;
    if (room <= 500) break;
    views.push(view.slice(0, room));
    used += Math.min(view.length, room);
  }
  return `You are the final checker of an automated code review. Other reviewers proposed the findings below for this pull request. Most automated findings are wrong or useless; keep only the ones a senior engineer would agree are real defects introduced by this PR.

${header(pr)}
For each finding decide:
- Is it a concrete failure (a specific input or situation, and what goes wrong)? Speculation ("might", "could potentially", "consider"), style, naming, missing tests/docs, and best-practice advice are NOT defects: drop them.
- Is it actually true given the diff below? If the code already handles it, drop it.
- Is it a duplicate of another finding (same root cause)? Keep only the clearest one.
- Severity: high = security hole, data loss/corruption, crash on a common path, wrong results for users; medium = wrong behavior in a real but narrower case; low = minor.
- Confidence (0-1) that it is a real defect a maintainer would fix.

Diffs (new-file line numbers):
${views.join('\n\n')}

Findings:
${candidates.map((c, i) => `F${i} [${c.origin}] ${c.file}:${c.line} \`${c.quote.slice(0, 160)}\` — ${c.issue}`).join('\n')}

Respond with ONLY a JSON object listing the findings to keep:
{"keep": [{"id": 0, "confidence": 0.9, "severity": "high"}]}  (ids without the F prefix; omit dropped findings)`;
}
