import { execFileSync } from 'node:child_process';

const git = (dir: string, args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

/**
 * Line numbers a change touched, per file, on one side of the diff:
 *  - "old": lines of the version at `from` that were changed or deleted.
 *    Pure insertions count as touching the line they were inserted after,
 *    so a new line inside a function still marks that function as changed.
 *  - "new": lines of the version at `to` that were added or rewritten.
 */
function touchedLines(
  dir: string,
  from: string,
  to: string,
  side: 'old' | 'new',
): Map<string, number[]> {
  const out = git(dir, ['diff', '-U0', '--no-renames', from, to]);
  const header = side === 'old' ? '--- ' : '+++ ';
  const hunk =
    side === 'old'
      ? /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/
      : /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
  const result = new Map<string, number[]>();
  let file: string | null = null;
  for (const line of out.split('\n')) {
    if (line.startsWith(header)) {
      file = line.endsWith(' /dev/null') ? null : line.slice(6); // "--- a/…" / "+++ b/…"
      continue;
    }
    const m = hunk.exec(line);
    if (!m || !file) continue;
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    const lines = result.get(file) ?? [];
    if (count === 0) {
      if (side === 'old') lines.push(Math.max(1, start));
    } else for (let i = 0; i < count; i++) lines.push(start + i);
    result.set(file, lines);
  }
  return result;
}

export const touchedOldLines = (dir: string, from: string, to: string) =>
  touchedLines(dir, from, to, 'old');

export const touchedNewLines = (dir: string, from: string, to: string) =>
  touchedLines(dir, from, to, 'new');

/** For each given old line of `path` at `sha`: the commit that last changed it. */
export function blameLines(
  dir: string,
  sha: string,
  path: string,
  lines: number[],
): string[] {
  if (!lines.length) return [];
  const ranges: string[] = [];
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  let start = sorted[0];
  let prev = start;
  for (const n of [...sorted.slice(1), Infinity]) {
    if (n === prev + 1) {
      prev = n;
      continue;
    }
    ranges.push('-L', `${start},${prev}`);
    start = prev = n;
  }
  let out = '';
  try {
    out = git(dir, ['blame', '-w', '--porcelain', ...ranges, sha, '--', path]);
  } catch {
    return []; // line range past end of file, binary, etc.
  }
  const shas: string[] = [];
  for (const line of out.split('\n')) {
    const m = /^([0-9a-f]{40}) \d+ \d+/.exec(line);
    if (m) shas.push(m[1]);
  }
  return shas;
}

/** Author time (unix seconds) of a commit. */
export function commitTime(dir: string, sha: string): number {
  return Number(git(dir, ['show', '-s', '--format=%at', sha]).trim());
}
