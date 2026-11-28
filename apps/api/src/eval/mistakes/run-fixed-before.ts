/**
 * Does "this file was fixed before" predict the next bug?
 *
 *   pnpm --filter api eval:fixed-before -- <repo-dir>[=name] ... [--days 90]
 *
 * Replays each repo's history in order. For every file a commit changes, we
 * decide (with only the history before it) whether check_change would warn
 * "this file needed 2+ bug fixes before". Then we look ahead: did a bug fix
 * touch that file within the next N days? If warned files get fixed much more
 * often than unwarned ones, the warning is worth showing.
 *
 * Uses commit subjects and paths only (fast; no blame, no parsing), so it
 * measures the file-level rule. A later fix is not proof that this commit
 * caused it, so "bug next" here means "the file needed a fix again soon".
 */
import { execFileSync } from 'node:child_process';
import { basename, resolve } from 'node:path';

import { isRankableSource } from '../cases';

const FIX =
  /\b(fix(e[sd])?|bug|regression|regress|broke(n)?|crash(es|ing)?|hotfix|revert)\b/i;
const NOT_FIX = /\b(typos?|lint|docs?|readme|changelog|format(ting)?)\b/i;
const DAY = 24 * 3600;
/** Control: warn on recent changes of any kind (is it fixes, or just activity?). */
const ANY_CHANGE = process.argv.includes('--any-change');

interface Commit {
  sha: string;
  time: number;
  subject: string;
  paths: string[];
  merge: boolean;
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function history(dir: string): Commit[] {
  const out = execFileSync(
    'git',
    [
      '-C',
      dir,
      'log',
      '--first-parent',
      '--name-only',
      '--format=%x00%H%x01%P%x01%at%x01%s',
      'HEAD',
    ],
    { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 },
  );
  const list: Commit[] = [];
  for (const block of out.split('\0').slice(1)) {
    const [head, ...rest] = block.split('\n');
    const [sha, parents, time, subject] = head.split('\x01');
    list.push({
      sha,
      time: Number(time),
      subject: subject ?? '',
      paths: rest.map((l) => l.trim()).filter(isRankableSource),
      merge: parents.split(' ').length > 1,
    });
  }
  return list.reverse(); // oldest first
}

const isFix = (c: Commit) => FIX.test(c.subject) && !NOT_FIX.test(c.subject);

interface Counts {
  warned: number;
  warnedBug: number;
  quiet: number;
  quietBug: number;
}

function run(
  dir: string,
  days: number,
  from: number,
  min: number,
  recent: number,
): Counts {
  const commits = history(dir);
  const end = commits[commits.length - 1]?.time ?? 0;
  // When each file was fixed, in time order (for the look-ahead).
  const fixTimes = new Map<string, number[]>();
  for (const c of commits)
    if (isFix(c))
      for (const p of c.paths)
        fixTimes.set(p, [...(fixTimes.get(p) ?? []), c.time]);
  const fixedSoFar = new Map<string, number[]>();
  const counts: Counts = { warned: 0, warnedBug: 0, quiet: 0, quietBug: 0 };
  const start = Math.max(0, commits.length - from);
  for (const [i, c] of commits.entries()) {
    const scored =
      i >= start && !c.merge && c.paths.length > 0 && c.paths.length <= 30;
    // Only changes whose look-ahead window is complete.
    if (scored && c.time + days * DAY <= end) {
      for (const p of c.paths) {
        const past = (fixedSoFar.get(p) ?? []).filter(
          (t) => !recent || t > c.time - recent * DAY,
        );
        const warned = past.length >= min;
        const next = (fixTimes.get(p) ?? []).some(
          (t) => t > c.time && t <= c.time + days * DAY,
        );
        if (warned) {
          counts.warned++;
          if (next) counts.warnedBug++;
        } else {
          counts.quiet++;
          if (next) counts.quietBug++;
        }
      }
    }
    if (ANY_CHANGE ? !c.merge : isFix(c))
      for (const p of c.paths)
        fixedSoFar.set(p, [...(fixedSoFar.get(p) ?? []), c.time]);
  }
  return counts;
}

function main() {
  const days = Number(arg('days', '90'));
  const from = Number(arg('commits', '3000'));
  const min = Number(arg('min', '2'));
  const recent = Number(arg('recent', '0'));
  const repos = process.argv
    .slice(2)
    .filter(
      (x, i, all) => !x.startsWith('--') && !all[i - 1]?.startsWith('--'),
    );
  const rows: Record<string, string | number>[] = [];
  const total: Counts = { warned: 0, warnedBug: 0, quiet: 0, quietBug: 0 };
  const row = (repo: string, c: Counts) => {
    const w = c.warnedBug / Math.max(1, c.warned);
    const q = c.quietBug / Math.max(1, c.quiet);
    return {
      repo,
      'file changes': c.warned + c.quiet,
      'warned %': `${((100 * c.warned) / Math.max(1, c.warned + c.quiet)).toFixed(1)}%`,
      'fixed again (warned)': `${(100 * w).toFixed(1)}%`,
      'fixed again (not warned)': `${(100 * q).toFixed(1)}%`,
      'times more likely': q ? (w / q).toFixed(1) : '-',
      'share of later fixes warned': `${((100 * c.warnedBug) / Math.max(1, c.warnedBug + c.quietBug)).toFixed(1)}%`,
    };
  };
  for (const spec of repos) {
    const [dirRaw, nameRaw] = spec.split('=');
    const dir = resolve(dirRaw);
    const c = run(dir, days, from, min, recent);
    for (const k of Object.keys(total) as (keyof Counts)[]) total[k] += c[k];
    rows.push(row(nameRaw ?? basename(dir), c));
  }
  rows.push(row('ALL', total));
  console.log(
    `Warn at ${min}+ fixes${recent ? ` in the last ${recent} days` : ''}; look-ahead ${days} days.`,
  );
  console.table(rows.slice(-1));
}

main();
