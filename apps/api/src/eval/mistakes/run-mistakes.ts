/**
 * Mistake eval: would a done-check have caught the files a change forgot?
 *
 *   pnpm --filter api eval:mistakes -- <repo-dir>[=name] ... [--planted 40] [--szz 40] [--out report.json]
 *
 * Two kinds of cases, both mined from git history (no LLM, no agent runs):
 *  - planted: a real commit that changed a function in file F and updated
 *    the other files that use it. We keep only F's edit (as if an agent forgot
 *    the rest) and check whether the forgotten files get flagged.
 *  - szz: a real bug. A "fix" commit B is traced back (git blame) to the
 *    commit A that last touched the fixed lines. Files B had to fix that A
 *    never touched are what A forgot; we check whether A would have flagged them.
 */
import { writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import { isRankableSource } from '../cases';
import { historyAt, snapshotAt, type Snapshot } from '../engine';
import { commits } from '../git-snapshot';
import { blameLines, commitTime, touchedOldLines } from './diff';
import {
  impactOf,
  missBucket,
  touchedSymbols,
  type ChangeInput,
} from './impact';

const FIX =
  /\b(fix(e[sd])?|bug|regression|regress|broke(n)?|crash(es|ing)?|hotfix)\b/i;
const NOT_FIX =
  /\b(typo|lint|docs?|readme|changelog|test(s)?|ci|deps?|bump|format)\b/i;
const YEAR = 365 * 24 * 3600;

interface Result {
  repo: string;
  kind: 'planted' | 'szz';
  sha: string;
  subject: string;
  changed: string[];
  expected: string[];
  flagged: string[];
  hit5: boolean;
  hit10: boolean;
  recall10: number;
  buckets: string[];
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const rankable = (paths: string[]) => paths.filter(isRankableSource);

let cached: { key: string; snap: Snapshot } | null = null;
function snap(dir: string, sha: string): Snapshot {
  const key = `${dir}@${sha}`;
  if (cached?.key !== key) cached = { key, snap: snapshotAt(dir, sha) };
  return cached.snap;
}

function only<T>(
  m: Map<string, T>,
  keep: (k: string) => boolean,
): Map<string, T> {
  return new Map([...m].filter(([k]) => keep(k)));
}

function score(
  repo: string,
  kind: Result['kind'],
  sha: string,
  subject: string,
  s: Snapshot,
  change: ChangeInput,
  expected: string[],
): Result {
  const flagged = impactOf(s, change).map((f) => f.path);
  const top5 = new Set(flagged.slice(0, 5));
  const top10 = new Set(flagged.slice(0, 10));
  const found = expected.filter((p) => top10.has(p));
  return {
    repo,
    kind,
    sha,
    subject,
    changed: [...change.touched.keys()],
    expected,
    flagged: flagged.slice(0, 10),
    hit5: expected.some((p) => top5.has(p)),
    hit10: found.length > 0,
    recall10: found.length / expected.length,
    buckets: expected
      .filter((p) => !top10.has(p))
      .map((p) => missBucket(s, change, p)),
  };
}

function planted(dir: string, repo: string, limit: number, out: Result[]) {
  let n = 0;
  for (const c of commits(dir, 'HEAD', 4000)) {
    if (n >= limit) break;
    if (c.parents.length !== 1) continue;
    const src = rankable(c.paths);
    if (src.length < 2 || src.length > 15) continue;
    const parent = c.parents[0];
    const touched = only(touchedOldLines(dir, parent, c.sha), (p) =>
      src.includes(p),
    );
    if (touched.size < 2) continue;
    const s = snap(dir, parent);
    // Pick the file whose changed symbols are named in the most other changed files.
    let best: { file: string; users: string[] } | null = null;
    for (const file of touched.keys()) {
      const names = [
        ...new Set(
          touchedSymbols(s, new Map([[file, touched.get(file)!]]))
            .filter(
              (x) => x.inner && x.name.length > 3 && /^[\w$]+$/.test(x.name),
            )
            .map((x) => x.name),
        ),
      ];
      if (!names.length) continue;
      const re = new RegExp(`\\b(${names.join('|').replace(/\$/g, '\\$')})\\b`);
      const users = [...touched.keys()].filter(
        (p) => p !== file && re.test(s.contents.get(p) ?? ''),
      );
      if (users.length && (!best || users.length > best.users.length))
        best = { file, users };
    }
    if (!best) continue;
    const change: ChangeInput = {
      touched: new Map([[best.file, touched.get(best.file)!]]),
      history: historyAt(dir, parent),
    };
    out.push(score(repo, 'planted', c.sha, c.subject, s, change, best.users));
    n++;
    process.stderr.write(`\r${repo} planted ${n}/${limit}`);
  }
  process.stderr.write('\n');
}

function szz(
  dir: string,
  repo: string,
  limit: number,
  out: Result[],
  stats: Record<string, number>,
) {
  const list = commits(dir, 'HEAD', 6000);
  const byFirstParent = new Map(list.map((c) => [c.sha, c]));
  let n = 0;
  for (const b of list) {
    if (n >= limit) break;
    if (
      b.parents.length !== 1 ||
      !FIX.test(b.subject) ||
      NOT_FIX.test(b.subject)
    )
      continue;
    const src = rankable(b.paths);
    if (!src.length || src.length > 10) continue;
    const fixed = only(touchedOldLines(dir, b.parents[0], b.sha), (p) =>
      src.includes(p),
    );
    const votes = new Map<string, number>();
    for (const [path, lines] of fixed)
      for (const sha of blameLines(dir, b.parents[0], path, lines))
        votes.set(sha, (votes.get(sha) ?? 0) + 1);
    const top = [...votes].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (!top) continue;
    const a = byFirstParent.get(top);
    if (!a || a.parents.length !== 1) continue;
    const aSrc = rankable(a.paths);
    if (!aSrc.length || aSrc.length > 30) continue;
    if (commitTime(dir, b.sha) - commitTime(dir, a.sha) > YEAR) continue;
    stats.bugs = (stats.bugs ?? 0) + 1;
    const s = snap(dir, a.parents[0]);
    const existing = new Set(s.files.map((f) => f.path));
    const missed = src.filter((p) => !aSrc.includes(p) && existing.has(p));
    if (!missed.length) {
      stats.sameFile = (stats.sameFile ?? 0) + 1;
      continue;
    }
    const change: ChangeInput = {
      touched: only(touchedOldLines(dir, a.parents[0], a.sha), (p) =>
        aSrc.includes(p),
      ),
      history: historyAt(dir, a.parents[0]),
    };
    if (!change.touched.size) continue;
    out.push(
      score(
        repo,
        'szz',
        a.sha,
        `${a.subject}  →  fixed by: ${b.subject}`,
        s,
        change,
        missed,
      ),
    );
    n++;
    process.stderr.write(`\r${repo} szz ${n}/${limit}`);
  }
  process.stderr.write('\n');
}

function summarize(rs: Result[]) {
  const pct = (x: number) =>
    `${((100 * x) / Math.max(1, rs.length)).toFixed(1)}%`;
  return {
    cases: rs.length,
    'caught@5': pct(rs.filter((r) => r.hit5).length),
    'caught@10': pct(rs.filter((r) => r.hit10).length),
    'recall@10': pct(rs.reduce((t, r) => t + r.recall10, 0)),
  };
}

function main() {
  const plantedN = Number(arg('planted', '40'));
  const szzN = Number(arg('szz', '40'));
  const outPath = arg('out', '');
  const repos = process.argv
    .slice(2)
    .filter(
      (a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--'),
    );
  const results: Result[] = [];
  const stats: Record<string, Record<string, number>> = {};
  for (const spec of repos) {
    const [dirRaw, nameRaw] = spec.split('=');
    const dir = resolve(dirRaw);
    const name = nameRaw ?? basename(dir);
    stats[name] = {};
    if (plantedN) planted(dir, name, plantedN, results);
    if (szzN) szz(dir, name, szzN, results, stats[name]);
  }
  const rows: Record<string, unknown>[] = [];
  for (const kind of ['planted', 'szz'] as const) {
    const ofKind = results.filter((r) => r.kind === kind);
    for (const repo of Object.keys(stats))
      rows.push({
        kind,
        repo,
        ...summarize(ofKind.filter((r) => r.repo === repo)),
      });
    rows.push({ kind, repo: 'ALL', ...summarize(ofKind) });
  }
  console.table(rows);
  console.log('SZZ bugs traced / fixed only inside the same files:', stats);

  const buckets = new Map<string, number>();
  for (const r of results)
    for (const b of r.buckets) buckets.set(b, (buckets.get(b) ?? 0) + 1);
  console.log('\nWhy forgotten files were missed (top 10):');
  for (const [b, c] of [...buckets].sort((x, y) => y[1] - x[1]))
    console.log(`  ${c}\t${b}`);

  if (outPath)
    writeFileSync(
      outPath,
      JSON.stringify({ summary: rows, stats, results }, null, 2),
    );
}

main();
