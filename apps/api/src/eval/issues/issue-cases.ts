import { execFileSync } from 'node:child_process';

import { isRankableSource } from '../cases';

/**
 * "Issue → code" cases: a closed bug report, and the lines its fix changed.
 * Fix commits come from the clone's own history (a squash-merged PR keeps
 * "Fixes #123" in its message); only the issue's text comes from GitHub.
 */
export interface IssueCase {
  repo: string;
  issue: number;
  title: string;
  body: string;
  labels: string[];
  /** The fix commit and its parent (the code the report was about). */
  sha: string;
  parent: string;
  /** Source files the fix changed that existed before it, with the old lines. */
  files: { path: string; ranges: [number, number][] }[];
}

const git = (dir: string, args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });

/** "Fixes #12", "closes: #3", "Resolved org/repo#7": the issues a commit closes. */
export function closedIssues(message: string, repo?: string): number[] {
  const out: number[] = [];
  for (const m of message.matchAll(
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi,
  )) {
    if (m[1] && repo && m[1].toLowerCase() !== repo.toLowerCase()) continue;
    const n = Number(m[2]);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** Commits that close issues, newest first: issue → fix commit (the first seen). */
export function fixCommits(
  dir: string,
  repo: string,
  max: number,
): Map<number, { sha: string; parent: string }> {
  const out = git(dir, [
    'log',
    'HEAD',
    `-n${max}`,
    '--format=%x00%H%x01%P%x01%B',
  ]);
  const fixes = new Map<number, { sha: string; parent: string }>();
  for (const block of out.split('\0').slice(1)) {
    const [sha, parents, message = ''] = block.split('\x01');
    const parent = parents.split(' ').filter(Boolean)[0];
    if (!parent) continue;
    for (const n of closedIssues(message, repo))
      if (!fixes.has(n)) fixes.set(n, { sha, parent });
  }
  return fixes;
}

/**
 * Old-side line ranges a diff changed, per file (`git diff -U0`). A pure
 * insertion is recorded at the line it follows, so it still counts.
 */
export function changedRanges(diff: string): Map<string, [number, number][]> {
  const files = new Map<string, [number, number][]>();
  let current: [number, number][] | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) {
      const path = line.slice(4).replace(/^a\//, '');
      current = path === '/dev/null' ? null : [];
      if (current) files.set(path, current);
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+/.exec(line);
    if (hunk && current) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      current.push(
        count === 0
          ? [Math.max(1, start), Math.max(1, start)]
          : [start, start + count - 1],
      );
    }
  }
  return files;
}

/** Source a fix can be in: not tests, and not generated type stubs (.d.ts). */
export const isFixable = (path: string) =>
  isRankableSource(path) && !path.endsWith('.d.ts');

/** What the fix commit changed, keeping source files that existed before. */
export function fixedLines(
  dir: string,
  parent: string,
  sha: string,
): IssueCase['files'] {
  const diff = git(dir, ['diff', '-U0', '--no-renames', parent, sha]);
  return [...changedRanges(diff)]
    .filter(([path, ranges]) => ranges.length && isFixable(path))
    .map(([path, ranges]) => ({ path, ranges }));
}

/** A report about broken behaviour, by its labels or its title. */
export function isBugIssue(issue: {
  title: string;
  labels: string[];
}): boolean {
  return (
    issue.labels.some((l) => /bug|defect|regression/i.test(l)) ||
    /^\s*\[?\s*bug\s*\]?\s*[:\]-]|\b(bug|broken|crash(es)?|fails?|error|not working|doesn'?t|wrong)\b/i.test(
      issue.title,
    )
  );
}

/** Whether a 1-based line range overlaps any of the ranges. */
export function overlaps(
  range: { startLine: number; endLine: number },
  ranges: [number, number][],
): boolean {
  return ranges.some(([a, b]) => range.startLine <= b && range.endLine >= a);
}
