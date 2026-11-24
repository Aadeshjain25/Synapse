/**
 * Accuracy baseline from git history.
 *
 *   pnpm --filter api eval:accuracy -- <repo-dir>[=name] ... [--per-repo 60] [--out report.json]
 *
 * For each repo: takes recent useful commits as tasks, rebuilds the code graph
 * at the commit before each one, asks the ranking engine (the one behind
 * plan_change) where the change goes, and scores it against the files the
 * commit really changed. No database, no LLM.
 */
import { writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import {
  scoreCase,
  summarize,
  toCase,
  type CaseScore,
  type EvalCase,
} from './cases';
import * as engine from './engine';
import { historyAt, rankFiles, snapshotAt } from './engine';
import { commits } from './git-snapshot';

interface Result extends EvalCase, CaseScore {
  ranked: string[];
  lists?: unknown;
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function main(): void {
  const perRepo = Number(arg('per-repo', '60'));
  const out = arg('out', '');
  const repos = process.argv
    .slice(2)
    .filter(
      (a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--'),
    );
  if (!repos.length) {
    console.error(
      'usage: run-eval <repo-dir>[=name] ... [--per-repo 60] [--out report.json]',
    );
    process.exit(1);
  }
  const results: Result[] = [];
  for (const spec of repos) {
    const [dirRaw, nameRaw] = spec.split('=');
    const dir = resolve(dirRaw);
    const name = nameRaw ?? basename(dir);
    const cases = commits(dir, 'HEAD', 3000)
      .map((c) => toCase(name, c))
      .filter((c): c is EvalCase => c !== null)
      .slice(0, perRepo);
    const started = Date.now();
    for (const [i, c] of cases.entries()) {
      const snap = snapshotAt(dir, c.parent);
      // Files the commit created can't be found before they exist: score
      // only files that were already there (skip the case if none were).
      const existing = new Set(snap.files.map((f) => f.path));
      c.expected = c.expected.filter((p) => existing.has(p));
      if (!c.expected.length) continue;
      const ranked = rankFiles(snap, c.task, historyAt(dir, c.parent));
      results.push({
        ...c,
        ...scoreCase(ranked, c.expected),
        ranked,
        lists: engine.lastLists,
      });
      process.stderr.write(`\r${name}: ${i + 1}/${cases.length}`);
    }
    process.stderr.write(`  (${Math.round((Date.now() - started) / 1000)}s)\n`);
  }

  const byRepo = new Map<string, Result[]>();
  for (const r of results)
    byRepo.set(r.repo, [...(byRepo.get(r.repo) ?? []), r]);
  const rows = [...byRepo].map(([repo, rs]) => ({ repo, ...summarize(rs) }));
  rows.push({ repo: 'ALL', ...summarize(results) });
  console.table(rows);

  const misses = results.filter((r) => !r.hit5).slice(0, 15);
  console.log('\nSample misses (right file not in top 5):');
  for (const m of misses)
    console.log(
      `- [${m.repo}] "${m.task}"\n    want: ${m.expected.join(', ')}\n    got:  ${m.ranked.slice(0, 3).join(', ') || '(nothing)'}`,
    );

  if (out)
    writeFileSync(out, JSON.stringify({ summary: rows, results }, null, 2));
}

main();
