import { isTestPath } from '../modules/scans/pipeline/cleanup/paths';
import {
  isSkippedPath,
  languageOf,
  PARSED_LANGUAGES,
} from '../modules/scans/pipeline/languages';

/**
 * Accuracy evaluation from git history: every useful past commit is a solved
 * task. Its subject is the question; the source files it changed are the
 * right answer; the commit before it is the code the agent would have seen.
 */
export interface EvalCase {
  repo: string;
  sha: string;
  parent: string;
  task: string;
  expected: string[];
}

export interface CommitInfo {
  sha: string;
  parents: string[];
  subject: string;
  paths: string[];
}

/** Subjects that say nothing about where the change is. */
const NOISE =
  /^(merge|revert|wip\b|bump|release|version|v?\d+\.\d+|chore\(deps|chore: release|update (changelog|readme|deps|dependencies)|typo|fix typos?|format|formatting|lint|prettier|style:|docs?:|ci:|build\(deps|deps)/i;

/** Anywhere in the subject: maintenance, not a feature or a fix. */
const NOISE_ANYWHERE =
  /\b(dependenc|deps\b|bump|upgrade|pre-?commit|changelog|typos?\b|spelling|lint(ing)?\b|tsconfig|ci\b)/i;

/** A parsed, non-test source file the engine can rank. */
export function isRankableSource(path: string): boolean {
  if (isSkippedPath(path) || isTestPath(path)) return false;
  const lang = languageOf(path);
  return !!lang && PARSED_LANGUAGES.has(lang);
}

/** "fix(auth): refresh token reuse (#12)" → "refresh token reuse". */
/** Gitmoji and emoji prefixes: "✨ Add …", ":sparkles: Add …". */
const stripEmoji = (subject: string) =>
  subject.replace(/^(?:\s*(?::[a-z0-9_+-]+:|[^\p{L}\p{N}\s(]+))+\s*/u, '');

export function cleanSubject(subject: string): string {
  return stripEmoji(subject)
    .replace(/\s*\(#\d+\)\s*$/, '')
    .replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '')
    .trim();
}

/** Turns a commit into a test case, or null when it can't fairly test ranking. */
export function toCase(repo: string, c: CommitInfo): EvalCase | null {
  if (c.parents.length !== 1) return null; // merges and the root commit
  const task = cleanSubject(c.subject);
  const bare = stripEmoji(c.subject).trim();
  if (NOISE.test(bare) || NOISE.test(task) || NOISE_ANYWHERE.test(bare))
    return null;
  if (task.split(/\s+/).length < 3 || task.length > 200) return null;
  const expected = [...new Set(c.paths.filter(isRankableSource))];
  if (expected.length < 1 || expected.length > 8) return null;
  // Mostly non-code changes (docs, config) with one incidental source file.
  if (expected.length * 3 < c.paths.length) return null;
  return { repo, sha: c.sha, parent: c.parents[0], task, expected };
}

export interface CaseScore {
  hit1: boolean;
  hit3: boolean;
  hit5: boolean;
  /** Share of the right files found in the top 5. */
  recall5: number;
  /** 1 / rank of the first right file (0 when not in the list). */
  rr: number;
  /** 1-based rank of the first right file, or null. */
  firstRank: number | null;
}

/** Scores one ranked file list against the files the commit changed. */
export function scoreCase(ranked: string[], expected: string[]): CaseScore {
  const want = new Set(expected);
  const idx = ranked.findIndex((p) => want.has(p));
  const firstRank = idx >= 0 ? idx + 1 : null;
  const top5 = ranked.slice(0, 5).filter((p) => want.has(p)).length;
  return {
    hit1: firstRank === 1,
    hit3: firstRank !== null && firstRank <= 3,
    hit5: firstRank !== null && firstRank <= 5,
    recall5: want.size ? top5 / Math.min(want.size, 5) : 0,
    rr: firstRank ? 1 / firstRank : 0,
    firstRank,
  };
}

export interface Summary {
  cases: number;
  hit1: number;
  hit3: number;
  hit5: number;
  recall5: number;
  mrr: number;
}

const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : 0);

/** Percentages (one decimal) over a set of scored cases. */
export function summarize(scores: CaseScore[]): Summary {
  const n = scores.length;
  const sum = (f: (s: CaseScore) => number) =>
    scores.reduce((a, s) => a + f(s), 0);
  return {
    cases: n,
    hit1: pct(
      sum((s) => +s.hit1),
      n,
    ),
    hit3: pct(
      sum((s) => +s.hit3),
      n,
    ),
    hit5: pct(
      sum((s) => +s.hit5),
      n,
    ),
    recall5: pct(
      sum((s) => s.recall5),
      n,
    ),
    mrr: n ? Math.round((1000 * sum((s) => s.rr)) / n) / 1000 : 0,
  };
}
