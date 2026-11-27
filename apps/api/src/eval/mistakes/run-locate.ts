/**
 * Locate eval: when a change caused a bug, would the done-check have pointed
 * the agent at the right function to re-check?
 *
 *   pnpm --filter api eval:locate -- <repo-dir>[=name] ... [--per-repo 30] [--out report.json]
 *
 * Cases are real bugs (SZZ): a fix commit B is traced back with git blame to
 * the commit A that wrote the lines B fixed. The functions A changed are the
 * candidates; the ones B later fixed are the answer. Only changes that touched
 * 2+ functions count (with one, pointing at it is trivial).
 */
import { writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import { isRankableSource } from '../cases';
import { historyAt, snapshotAt, type Snapshot } from '../engine';
import { commits } from '../git-snapshot';
import {
  blameLines,
  commitTime,
  touchedNewLines,
  touchedOldLines,
} from './diff';
import { touchedSymbols } from './impact';
import { rankChangedFunctions } from './risk';

const FIX =
  /\b(fix(e[sd])?|bug|regression|regress|broke(n)?|crash(es|ing)?|hotfix)\b/i;
const NOT_FIX =
  /\b(typo|lint|docs?|readme|changelog|test(s)?|ci|deps?|bump|format)\b/i;
const YEAR = 365 * 24 * 3600;

interface Result {
  repo: string;
  cause: string;
  fix: string;
  candidates: number;
  answer: string[];
  ranked: string[];
  ours1: boolean;
  ours3: boolean;
  churn1: boolean;
  random1: number;
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const only = <T>(m: Map<string, T>, keep: (k: string) => boolean) =>
  new Map([...m].filter(([k]) => keep(k)));

function run(dir: string, repo: string, limit: number, out: Result[]) {
  const list = commits(dir, 'HEAD', 6000);
  const byId = new Map(list.map((c) => [c.sha, c]));
  let n = 0;
  for (const b of list) {
    if (n >= limit) break;
    if (
      b.parents.length !== 1 ||
      !FIX.test(b.subject) ||
      NOT_FIX.test(b.subject)
    )
      continue;
    const src = b.paths.filter(isRankableSource);
    if (!src.length || src.length > 10) continue;
    const fixed = only(touchedOldLines(dir, b.parents[0], b.sha), (p) =>
      src.includes(p),
    );
    const votes = new Map<string, number>();
    for (const [path, lines] of fixed)
      for (const sha of blameLines(dir, b.parents[0], path, lines))
        votes.set(sha, (votes.get(sha) ?? 0) + 1);
    const top = [...votes].sort((x, y) => y[1] - x[1])[0]?.[0];
    const a = top ? byId.get(top) : undefined;
    if (!a || a.parents.length !== 1) continue;
    const aSrc = a.paths.filter(isRankableSource);
    if (!aSrc.length || aSrc.length > 30) continue;
    if (commitTime(dir, b.sha) - commitTime(dir, a.sha) > YEAR) continue;

    // The answer: functions the fix rewrote (in the code just before the fix).
    const beforeFix: Snapshot = snapshotAt(dir, b.parents[0]);
    const answer = new Set(
      touchedSymbols(beforeFix, fixed)
        .filter((h) => h.inner)
        .map((h) => `${h.path}#${h.name}`),
    );
    if (!answer.size) continue;

    // The candidates: functions the cause wrote (in the code right after it).
    const afterCause = snapshotAt(dir, a.sha);
    const written = only(touchedNewLines(dir, a.parents[0], a.sha), (p) =>
      aSrc.includes(p),
    );
    const ranked = rankChangedFunctions(afterCause, {
      written,
      history: historyAt(dir, a.parents[0]),
    });
    if (ranked.length < 2) continue;
    if (!ranked.some((r) => answer.has(`${r.path}#${r.name}`))) continue; // renamed/moved since
    const key = (r: { path: string; name: string }) => `${r.path}#${r.name}`;
    const byChurn = [...ranked].sort((x, y) => y.churn - x.churn);
    const right = ranked.filter((r) => answer.has(key(r))).length;
    out.push({
      repo,
      cause: a.subject,
      fix: b.subject,
      candidates: ranked.length,
      answer: [...answer],
      ranked: ranked.slice(0, 5).map(key),
      ours1: answer.has(key(ranked[0])),
      ours3: ranked.slice(0, 3).some((r) => answer.has(key(r))),
      churn1: answer.has(key(byChurn[0])),
      random1: right / ranked.length,
    });
    n++;
    process.stderr.write(`\r${repo} ${n}/${limit}`);
  }
  process.stderr.write('\n');
}

function summarize(rs: Result[]) {
  const pct = (x: number) =>
    `${((100 * x) / Math.max(1, rs.length)).toFixed(1)}%`;
  return {
    cases: rs.length,
    'avg functions changed': (
      rs.reduce((t, r) => t + r.candidates, 0) / Math.max(1, rs.length)
    ).toFixed(1),
    'random pick': pct(rs.reduce((t, r) => t + r.random1, 0)),
    'biggest edit first': pct(rs.filter((r) => r.churn1).length),
    'Synapse top 1': pct(rs.filter((r) => r.ours1).length),
    'Synapse top 3': pct(rs.filter((r) => r.ours3).length),
  };
}

function main() {
  const perRepo = Number(arg('per-repo', '30'));
  const outPath = arg('out', '');
  const repos = process.argv
    .slice(2)
    .filter(
      (x, i, all) => !x.startsWith('--') && !all[i - 1]?.startsWith('--'),
    );
  const results: Result[] = [];
  for (const spec of repos) {
    const [dirRaw, nameRaw] = spec.split('=');
    run(
      resolve(dirRaw),
      nameRaw ?? basename(resolve(dirRaw)),
      perRepo,
      results,
    );
  }
  const names = [...new Set(results.map((r) => r.repo))];
  console.table([
    ...names.map((repo) => ({
      repo,
      ...summarize(results.filter((r) => r.repo === repo)),
    })),
    { repo: 'ALL', ...summarize(results) },
  ]);
  if (outPath) writeFileSync(outPath, JSON.stringify({ results }, null, 2));
}

main();
