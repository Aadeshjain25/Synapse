import { isTestPath } from '../scans/pipeline/cleanup/paths';
import { languageOf } from '../scans/pipeline/languages';
import { isBugFix, newLineFor } from '../review/past-fix-memory';

/**
 * Never Twice: warn when a pull request deletes or rewrites lines that a
 * past bug fix added, so the bug doesn't quietly come back. Deterministic
 * (git blame + commit messages), no AI.
 */

/** The commit that last wrote a line, with what's needed to judge it. */
export interface FixCommit {
  sha: string;
  title: string;
  body?: string;
  pr?: number | null;
  at?: Date | null;
}

export interface RemovedLine {
  /** Old-side line number. */
  line: number;
  text: string;
}

export interface NeverTwiceWarning {
  path: string;
  /** New-side line to anchor an inline comment on. */
  line: number;
  /** Old-side lines this PR removes or rewrites that came from the fix. */
  removed: RemovedLine[];
  fix: FixCommit;
  /** Issue the fix closed, when its message says so. */
  issue: number | null;
}

export interface NeverTwiceOptions {
  /** Fixes older than this are ignored. */
  maxAgeDays: number;
  /** Warnings per PR. */
  maxWarnings: number;
  /** "Now" for the age cutoff (the PR's time in replays). */
  now: Date;
}

export const NEVER_TWICE_DEFAULTS = { maxAgeDays: 730, maxWarnings: 3 };

/**
 * NEVER_TWICE (default off) and NEVER_TWICE_MAX_AGE_DAYS. Off by default:
 * the Dec 2026 replay (600 changes, 4 repos) found only 2.6% of warnings
 * were followed by the bug coming back, so it isn't precise enough to show.
 */
export function neverTwiceEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const v = env.NEVER_TWICE?.trim();
  return !!v && /^(1|true|on|yes)$/i.test(v);
}

export function neverTwiceMaxAgeDays(
  env: Record<string, string | undefined> = process.env,
): number {
  const n = Number(env.NEVER_TWICE_MAX_AGE_DAYS);
  return Number.isFinite(n) && n > 0 ? n : NEVER_TWICE_DEFAULTS.maxAgeDays;
}

/** Lines with no behaviour of their own: braces, comments, imports. */
const TRIVIAL =
  /^\s*([{}()[\];,]*|\/\/.*|#.*|\/?\*.*|<!--.*|import .*|from .* import .*|package .*|require .*|export \{.*|end|else|\}\s*else\s*\{|return;?|pass|break;?|continue;?|\)\s*\{?|\}\s*\)\s*;?)\s*$/;

/** A line that decides something: a guard, check, early exit or await. */
const GUARD =
  /\b(if|elif|unless|when|switch|case|return|throw|raise|await|catch|except|assert|require)\b|(===?|!==?|<=|>=|\?\?|&&|\|\|)|\b(null|undefined|None|nil)\b/;

const ISSUE_REF =
  /\b(?:fix(?:es|ed)?|close[sd]?|resolve[sd]?)\s*:?\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/i;
const FIX_WORDS =
  /\b(fix(e[sd])?|bug|regression|crash(es|ed|ing)?|broke(n)?|incorrect|wrong|error|exception|leak|race|deadlock|null pointer|npe|panic)\b/i;
/** Changes that touch lines without changing behaviour. */
const NOT_BEHAVIOUR =
  /\b(format(ting)?|prettier|lint(ing)?|rename[sd]?|typo|whitespace|indent(ation)?|style|refactor|reformat|move[sd]?|cleanup|clean up)\b/i;

/** Generated, vendored or non-code files: never warned on. */
const SKIP_PATH =
  /(^|\/)(dist|build|vendor|node_modules|__generated__|generated)\//i;
/** Test code in any language (isTestPath misses some Ruby/Go/Java layouts). */
const TEST_PATH =
  /(^|\/)(spec|specs|test|tests|__tests__|testing|e2e|fixtures?)\/|(_test\.go|_spec\.rb|_test\.py|Tests?\.java|Tests?\.kt|\.(spec|test)\.[cm]?[jt]sx?)$/;
const SKIP_FILE =
  /(\.lock|\.min\.(js|css)|\.snap|\.svg|\.md|\.mdx|\.txt|\.json|\.ya?ml|\.po|\.properties|\.lock\.json|lock\.yaml)$/i;

export const normalise = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Issue number a fix commit closed ("Fixes #398", "closes owner/repo#12"). */
export function issueOf(fix: FixCommit): number | null {
  const m = ISSUE_REF.exec(`${fix.title}\n${fix.body ?? ''}`);
  return m ? Number(m[1]) : null;
}

/**
 * A real bug fix: the title says so (not housekeeping), and either it names
 * an issue or its message talks about a bug, and it isn't a formatting,
 * rename or refactor commit.
 */
export function isRealFix(fix: FixCommit): boolean {
  if (!isBugFix(fix.title)) return false;
  if (NOT_BEHAVIOUR.test(fix.title)) return false;
  return (
    issueOf(fix) !== null || FIX_WORDS.test(`${fix.title}\n${fix.body ?? ''}`)
  );
}

/** Paths worth checking: real source files, not tests or generated code. */
export function checkablePath(path: string): boolean {
  if (
    isTestPath(path) ||
    TEST_PATH.test(path) ||
    SKIP_PATH.test(path) ||
    SKIP_FILE.test(path)
  )
    return false;
  const lang = languageOf(path);
  return !!lang && lang !== 'graphql' && lang !== 'prisma';
}

/** Removed (old-side) and added lines of a unified diff patch. */
export function patchLines(patch: string): {
  removed: RemovedLine[];
  added: string[];
} {
  const removed: RemovedLine[] = [];
  const added: string[] = [];
  let oldLine = 0;
  for (const line of patch.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(line);
    if (h) {
      oldLine = Number(h[1]);
      continue;
    }
    if (line.startsWith('\\')) continue;
    if (line.startsWith('-')) {
      removed.push({ line: oldLine, text: line.slice(1) });
      oldLine++;
    } else if (line.startsWith('+')) {
      added.push(line.slice(1));
    } else {
      oldLine++;
    }
  }
  return { removed, added };
}

/**
 * Removed lines that matter: not trivial, and not re-added anywhere in the
 * PR (moved code is not removed code).
 */
export function meaningfulRemoved(
  removed: RemovedLine[],
  addedAnywhere: Set<string>,
): RemovedLine[] {
  return removed.filter((r) => {
    const t = normalise(r.text);
    return t.length > 3 && !TRIVIAL.test(r.text) && !addedAnywhere.has(t);
  });
}

/** Enough of the fix is gone: 2+ lines, or one line that is a guard/check. */
export function enoughRemoved(lines: RemovedLine[]): boolean {
  return lines.length >= 2 || lines.some((l) => GUARD.test(l.text));
}

/**
 * Warnings for one file. `blame` maps old-side line numbers to the commit
 * that last wrote them, at the PR's base.
 */
export function fileWarnings(
  path: string,
  patch: string,
  blame: Map<number, FixCommit>,
  addedAnywhere: Set<string>,
  opts: NeverTwiceOptions,
): NeverTwiceWarning[] {
  const { removed } = patchLines(patch);
  const candidates = meaningfulRemoved(removed, addedAnywhere);
  const cutoff = opts.now.getTime() - opts.maxAgeDays * 24 * 3600 * 1000;
  const byFix = new Map<string, { fix: FixCommit; lines: RemovedLine[] }>();
  for (const r of candidates) {
    const fix = blame.get(r.line);
    if (!fix || !isRealFix(fix)) continue;
    if (fix.at && fix.at.getTime() < cutoff) continue;
    const entry = byFix.get(fix.sha) ?? { fix, lines: [] };
    entry.lines.push(r);
    byFix.set(fix.sha, entry);
  }
  const warnings: NeverTwiceWarning[] = [];
  for (const { fix, lines } of byFix.values()) {
    if (!enoughRemoved(lines)) continue;
    warnings.push({
      path,
      line: newLineFor(patch, lines[0].line) ?? 1,
      removed: lines,
      fix,
      issue: issueOf(fix),
    });
  }
  return warnings;
}

/** Normalised added lines of every file in the PR. */
export function addedSet(patches: (string | undefined)[]): Set<string> {
  const set = new Set<string>();
  for (const p of patches)
    if (p) for (const a of patchLines(p).added) set.add(normalise(a));
  return set;
}

/** Most lines first, then the most recent fix; at most `max`. */
export function rankWarnings(
  warnings: NeverTwiceWarning[],
  max: number,
): NeverTwiceWarning[] {
  return [...warnings]
    .sort(
      (a, b) =>
        b.removed.length - a.removed.length ||
        (b.fix.at?.getTime() ?? 0) - (a.fix.at?.getTime() ?? 0),
    )
    .slice(0, max);
}

const lineSpan = (lines: RemovedLine[]) => {
  const nums = lines.map((l) => l.line);
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  return lo === hi ? `line ${lo}` : `lines ${lo}–${hi}`;
};

const month = (d?: Date | null) =>
  d
    ? d.toLocaleDateString('en-GB', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : null;

/** The PR comment section (empty string when there's nothing to say). */
export function renderNeverTwice(
  warnings: NeverTwiceWarning[],
  repoUrl: string,
): string {
  if (!warnings.length) return '';
  const out = ['#### ⚠️ Never Twice: this may undo a past fix', ''];
  for (const w of warnings) {
    const ref = w.fix.pr
      ? `[#${w.fix.pr}](${repoUrl}/pull/${w.fix.pr})`
      : `[${w.fix.sha.slice(0, 7)}](${repoUrl}/commit/${w.fix.sha})`;
    const when = month(w.fix.at);
    const issue = w.issue
      ? `, which closed [#${w.issue}](${repoUrl}/issues/${w.issue})`
      : '';
    out.push(
      `- \`${w.path}\` ${lineSpan(w.removed)} came from ${ref} **"${w.fix.title.slice(0, 120)}"**${when ? ` (${when})` : ''}${issue}.`,
    );
    out.push('  This PR removes:');
    for (const l of w.removed.slice(0, 2))
      out.push(`  \`${normalise(l.text).slice(0, 120)}\``);
    out.push(
      "  If the new code doesn't cover that case, the bug may come back.",
    );
  }
  out.push('');
  return out.join('\n');
}
