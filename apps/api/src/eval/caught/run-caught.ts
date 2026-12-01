/**
 * Replay eval: would today's checks have warned on the change that caused a
 * real bug, at the place the bug was later fixed?
 *
 *   pnpm --filter api eval:caught -- <repo-dir>[=name] ... [--per-repo 40] [--days 60] [--out report.json]
 *
 * Cases (SZZ): a fix commit B is traced with `git blame -w -M -C` (ignores
 * whitespace, follows moved and copied lines) to the commit A that wrote the
 * lines B changed. A is "the PR that caused it". We replay today's checks on A,
 * using only the code and history before A:
 *  - re-read list: top 3 changed functions (recheckFirst's ranking);
 *  - missed callers: top 5 other files flagged by impactOf;
 *  - fixed before: files pastFixNotes warns on (2+ recent fixes or a fix
 *    naming the same function).
 * A check "caught" the bug when its warning names a function (re-read) or a
 * file (callers, fixed before) that B later fixed.
 *
 * Every check is compared with a dumb baseline at the same budget:
 *  - re-read: the 3 functions with the most changed lines;
 *  - missed callers: 5 random other files that import a changed file
 *    (approximated by random other files, the honest floor);
 *  - fixed before: the same number of A's files, biggest edits first.
 * Noise: on "clean" commits (no fix touched their files within --days), how
 * often does each check warn at all.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import { pastFixNotes, type PastChange } from '../../modules/mcp/past-fixes';
import { repoArgs } from '../args';
import { isRankableSource } from '../cases';
import { historyAt, snapshotAt } from '../engine';
import { touchedNewLines, touchedOldLines } from '../mistakes/diff';
import { impactOf } from '../mistakes/impact';
import { rankChangedFunctions } from '../mistakes/risk';

const FIX =
  /\b(fix(e[sd])?|bug|regression|regress|broke(n)?|crash(es|ing)?|hotfix)\b/i;
const NOT_FIX =
  /\b(typos?|lint|docs?|readme|changelog|tests?|ci|deps?|bump|format(ting)?|i18n|translations?|copy)\b/i;
const DAY = 24 * 3600;

const git = (dir: string, args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

interface Commit {
  sha: string;
  parents: string[];
  time: number;
  subject: string;
  paths: string[];
}

function log(dir: string): Commit[] {
  const out = git(dir, [
    'log',
    'HEAD',
    '--name-only',
    '--format=%x00%H%x01%P%x01%at%x01%s',
  ]);
  return out
    .split('\0')
    .slice(1)
    .map((block) => {
      const [head, ...rest] = block.split('\n');
      const [sha, parents, time, subject] = head.split('\x01');
      return {
        sha,
        parents: parents ? parents.split(' ') : [],
        time: Number(time),
        subject: subject ?? '',
        paths: rest.map((l) => l.trim()).filter(isRankableSource),
      };
    });
}

const isFix = (c: Commit) => FIX.test(c.subject) && !NOT_FIX.test(c.subject);

/** blame -w -M -C over the given old lines: the commits that wrote them. */
function blame(dir: string, sha: string, path: string, lines: number[]) {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  const ranges: string[] = [];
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
  try {
    const out = git(dir, [
      'blame',
      '-w',
      '-M',
      '-C',
      '--porcelain',
      ...ranges,
      sha,
      '--',
      path,
    ]);
    return [...out.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)].map((m) => m[1]);
  } catch {
    return [];
  }
}

/** History before `at`, newest first, with times (for "recent" fixes). */
function pastAt(all: Commit[], at: number): PastChange[] {
  return all
    .filter((c) => c.time < at && c.parents.length === 1)
    .map((c) => ({
      title: c.subject,
      paths: c.paths,
      at: new Date(c.time * 1000),
    }));
}

interface Case {
  repo: string;
  cause: string;
  causeSubject: string;
  fix: string;
  fixSubject: string;
  days: number;
  fixedFiles: string[];
  fixedFunctions: string[];
  changedFunctions: number;
  reread: { ours: boolean; base: boolean };
  callers: { ours: boolean; base: number; newFiles: number };
  fixedBefore: { warned: number; ours: boolean; base: boolean };
}

const only = <T>(m: Map<string, T>, keep: (k: string) => boolean) =>
  new Map([...m].filter(([k]) => keep(k)));

function runRepo(
  dir: string,
  repo: string,
  perRepo: number,
  days: number,
): { cases: Case[]; clean: { n: number; fixedBefore: number } } {
  const all = log(dir);
  const byId = new Map(all.map((c) => [c.sha, c]));
  const oldest = all[all.length - 1]?.time ?? 0;
  const cases: Case[] = [];
  const causes = new Set<string>();

  for (const b of all) {
    if (cases.length >= perRepo) break;
    if (b.parents.length !== 1 || !isFix(b)) continue;
    const src = b.paths;
    if (!src.length || src.length > 10) continue;
    const fixed = only(touchedOldLines(dir, b.parents[0], b.sha), (p) =>
      src.includes(p),
    );
    const votes = new Map<string, number>();
    for (const [path, lines] of fixed)
      for (const sha of blame(dir, b.parents[0], path, lines))
        votes.set(sha, (votes.get(sha) ?? 0) + 1);
    const top = [...votes].sort((x, y) => y[1] - x[1])[0]?.[0];
    const a = top ? byId.get(top) : undefined;
    // Skip shallow-boundary commits (no parent in the clone), merges, and
    // causes that were themselves fixes or too large to review.
    if (!a || a.parents.length !== 1 || !byId.has(a.parents[0])) continue;
    if (isFix(a) || !a.paths.length || a.paths.length > 30) continue;
    const gap = (b.time - a.time) / DAY;
    if (gap <= 0 || gap > days || a.time - oldest < 45 * DAY) continue;

    const beforeFix = snapshotAt(dir, b.parents[0]);
    const fixedFns = new Set<string>();
    for (const s of beforeFix.symbols) {
      if (s.kind !== 'FUNCTION' && s.kind !== 'METHOD') continue;
      const path = beforeFix.files.find((f) => f.id === s.fileId)?.path;
      const lines = path ? fixed.get(path) : undefined;
      if (lines?.some((l) => l >= s.startLine && l <= s.endLine))
        fixedFns.add(`${path}#${s.name}`);
    }
    const fixedFiles = [...fixed.keys()];

    // Re-read list: rank A's changed functions in the code right after A.
    const afterCause = snapshotAt(dir, a.sha);
    const written = only(touchedNewLines(dir, a.parents[0], a.sha), (p) =>
      a.paths.includes(p),
    );
    const ranked = rankChangedFunctions(afterCause, {
      written,
      history: historyAt(dir, a.parents[0]),
    });
    const key = (r: { path: string; name: string }) => `${r.path}#${r.name}`;
    const byChurn = [...ranked].sort((x, y) => y.churn - x.churn);
    const reread = {
      ours: ranked.slice(0, 3).some((r) => fixedFns.has(key(r))),
      base: byChurn.slice(0, 3).some((r) => fixedFns.has(key(r))),
    };

    // Missed callers: files A didn't touch that impactOf flags.
    const beforeCause = snapshotAt(dir, a.parents[0]);
    const touched = only(touchedOldLines(dir, a.parents[0], a.sha), (p) =>
      a.paths.includes(p),
    );
    const flagged = touched.size
      ? impactOf(beforeCause, {
          touched,
          history: historyAt(dir, a.parents[0]),
        })
          .slice(0, 5)
          .map((f) => f.path)
      : [];
    const newFiles = fixedFiles.filter((p) => !a.paths.includes(p));
    const sources = beforeCause.files.filter((f) =>
      isRankableSource(f.path),
    ).length;
    const callers = {
      ours: newFiles.some((p) => flagged.includes(p)),
      // Chance that 5 random other files include one of the new files.
      base: newFiles.length
        ? 1 -
          Math.pow(
            1 - newFiles.length / Math.max(1, sources - a.paths.length),
            5,
          )
        : 0,
      newFiles: newFiles.length,
    };

    // Fixed before: file-level warnings with history before A only.
    const notes = pastFixNotes(
      a.paths.map((p) => ({ path: p, functions: [] })),
      pastAt(all, a.time),
      5,
      new Date(a.time * 1000),
    );
    const warnedFiles = a.paths.filter((p) =>
      notes.some((n) => n.startsWith(`${p} `)),
    );
    const bigFirst = [...a.paths].sort(
      (x, y) => (written.get(y)?.length ?? 0) - (written.get(x)?.length ?? 0),
    );
    const fixedBefore = {
      warned: warnedFiles.length,
      ours: warnedFiles.some((p) => fixedFiles.includes(p)),
      base: bigFirst
        .slice(0, warnedFiles.length)
        .some((p) => fixedFiles.includes(p)),
    };

    causes.add(a.sha);
    cases.push({
      repo,
      cause: a.sha.slice(0, 8),
      causeSubject: a.subject,
      fix: b.sha.slice(0, 8),
      fixSubject: b.subject,
      days: Math.round(gap),
      fixedFiles,
      fixedFunctions: [...fixedFns],
      changedFunctions: ranked.length,
      reread,
      callers,
      fixedBefore,
    });
    process.stderr.write(`\r${repo} ${cases.length}/${perRepo}`);
  }
  process.stderr.write('\n');

  // Noise: non-fix commits whose files no fix touched within `days`.
  const fixes = all.filter(isFix);
  const end = all[0]?.time ?? 0;
  let n = 0;
  let warned = 0;
  for (const c of all) {
    if (n >= perRepo) break;
    if (c.parents.length !== 1 || isFix(c) || causes.has(c.sha)) continue;
    if (!c.paths.length || c.paths.length > 30) continue;
    if (c.time + days * DAY > end || c.time - oldest < 45 * DAY) continue;
    const laterFix = fixes.some(
      (f) =>
        f.time > c.time &&
        f.time <= c.time + days * DAY &&
        f.paths.some((p) => c.paths.includes(p)),
    );
    if (laterFix) continue;
    n++;
    const notes = pastFixNotes(
      c.paths.map((p) => ({ path: p, functions: [] })),
      pastAt(all, c.time),
      5,
      new Date(c.time * 1000),
    );
    if (notes.length) warned++;
  }
  return { cases, clean: { n, fixedBefore: warned } };
}

const pct = (x: number, n: number) =>
  `${((100 * x) / Math.max(1, n)).toFixed(1)}%`;

function main() {
  const perRepo = Number(arg('per-repo', '40'));
  const days = Number(arg('days', '60'));
  const out = arg('out', '');
  const cases: Case[] = [];
  let cleanN = 0;
  let cleanWarned = 0;
  for (const spec of repoArgs(process.argv.slice(2))) {
    const [dirRaw, name] = spec.split('=');
    const dir = resolve(dirRaw);
    const r = runRepo(dir, name ?? basename(dir), perRepo, days);
    cases.push(...r.cases);
    cleanN += r.clean.n;
    cleanWarned += r.clean.fixedBefore;
  }
  const n = cases.length;
  const count = (f: (c: Case) => boolean) => cases.filter(f).length;
  const multi = cases.filter((c) => c.changedFunctions >= 2);
  const cross = cases.filter((c) => c.callers.newFiles > 0);
  const warnedFb = cases.filter((c) => c.fixedBefore.warned > 0);
  console.log(`\n${n} traced bugs (fix within ${days} days of its cause)\n`);
  console.table([
    {
      check: 're-read top 3 functions',
      cases: multi.length,
      caught: pct(multi.filter((c) => c.reread.ours).length, multi.length),
      'dumb baseline': pct(
        multi.filter((c) => c.reread.base).length,
        multi.length,
      ),
      note: 'biggest edits; only changes with 2+ functions',
    },
    {
      check: 'missed callers (top 5)',
      cases: cross.length,
      caught: pct(cross.filter((c) => c.callers.ours).length, cross.length),
      'dumb baseline': pct(
        cross.reduce((t, c) => t + c.callers.base, 0),
        cross.length,
      ),
      note: 'random 5 files; only bugs fixed in a file the cause did not touch',
    },
    {
      check: 'fixed before (file)',
      cases: warnedFb.length,
      caught: pct(
        warnedFb.filter((c) => c.fixedBefore.ours).length,
        warnedFb.length,
      ),
      'dumb baseline': pct(
        warnedFb.filter((c) => c.fixedBefore.base).length,
        warnedFb.length,
      ),
      note: 'same number of files, biggest edits; only when it warned',
    },
  ]);
  const anyHit = count((c) => c.callers.ours || c.fixedBefore.ours);
  console.log(
    `Bugs where a pointed warning (missed caller or fixed-before) named a fixed file: ${anyHit}/${n} = ${pct(anyHit, n)}`,
  );
  console.log(
    `Fixed-before warned on ${pct(warnedFb.length, n)} of bug-causing changes vs ${pct(cleanWarned, cleanN)} of ${cleanN} clean changes`,
  );
  console.log(
    `Bugs fixed only in files the cause touched: ${pct(n - cross.length, n)} (missed-caller checks can't catch these)`,
  );
  if (out) writeFileSync(out, JSON.stringify(cases, null, 2));
}

main();
