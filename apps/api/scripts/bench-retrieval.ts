/**
 * Past-commit retrieval benchmark: does plan_change find the right files?
 *
 * For each past commit, it rebuilds the code graph as it was just before the
 * commit, gives plan_change's file-finder the commit title as the task, and
 * checks the predicted files against the files the commit really changed.
 * Offline and free: no AI, no database, no network.
 *
 *   pnpm --filter api exec ts-node --transpile-only scripts/bench-retrieval.ts
 *   … --repo ../.. --limit 40 --max-files 25 --json out.json
 *
 * Only files that existed before the commit count (a new file can't be
 * predicted from the old code). Docs, chores, merges and huge commits are
 * skipped.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

import { buildPlan } from '../src/modules/mcp/plan';
import {
  buildGraph,
  type GraphFile,
} from '../src/modules/scans/pipeline/graph/build-graph';
import { parseFile } from '../src/modules/scans/pipeline/graph/parse-file';
import { ImportResolver } from '../src/modules/scans/pipeline/graph/resolve-imports';
import { isTestPath } from '../src/modules/scans/pipeline/cleanup/paths';

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const repo = arg('repo', '../..');
const limit = Number(arg('limit', '60'));
const maxFiles = Number(arg('max-files', '25'));
const jsonOut = arg('json', '');
/** --no-history: score without learning from earlier commits (the old behaviour). */
const useHistory = !process.argv.includes('--no-history');

const SOURCE = /\.[cm]?[jt]sx?$/;
const SKIP_TITLE =
  /^(chore|docs|ci|build|style)\b|^merge\b|dependabot|initial commit|^fixed$/i;
const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });

/** "feat(mcp): one-shot brief" → "one-shot brief" (the scope would give the answer away). */
const taskOf = (subject: string) =>
  subject.replace(/^\w+(\([^)]*\))?!?:\s*/, '');

/** Every file's content at a commit, in one git call. */
function snapshot(rev: string): Map<string, string> {
  const paths = git('ls-tree', '-r', '--name-only', rev)
    .split('\n')
    .filter(
      (p) =>
        p &&
        (SOURCE.test(p) || /(package|tsconfig)\.json$/.test(p)) &&
        !p.includes('node_modules/'),
    );
  const input = paths.map((p) => `${rev}:${p}`).join('\n') + '\n';
  const out = execFileSync('git', ['cat-file', '--batch'], {
    cwd: repo,
    input,
    maxBuffer: 512 * 1024 * 1024,
  });
  const files = new Map<string, string>();
  let at = 0;
  for (const path of paths) {
    const nl = out.indexOf(0x0a, at);
    const header = out.subarray(at, nl).toString();
    const size = Number(header.split(' ')[2]);
    if (Number.isNaN(size)) {
      at = nl + 1;
      continue;
    }
    files.set(path, out.subarray(nl + 1, nl + 1 + size).toString('utf8'));
    at = nl + 1 + size + 1;
  }
  return files;
}

function planFor(
  task: string,
  contents: Map<string, string>,
  history: { title: string; paths: string[] }[],
) {
  const sources = [...contents.keys()].filter(
    (p) => SOURCE.test(p) && !p.includes('/public/'),
  );
  const configs = new Map([...contents].filter(([p]) => p.endsWith('.json')));
  const parsed: GraphFile[] = [];
  sources.forEach((p, i) => {
    try {
      parsed.push({
        id: `f${i}`,
        path: p,
        analysis: parseFile(p, contents.get(p) ?? ''),
      });
    } catch {
      /* unparsable file: skip, like the scan does */
    }
  });
  const graph = buildGraph(
    parsed,
    new ImportResolver(new Set(contents.keys()), configs),
  );
  const files = parsed.map((f) => ({ id: f.id, path: f.path, loc: 0 }));
  const pathById = new Map(files.map((f) => [f.id, f.path]));
  const usedBy = new Map<string, number>();
  for (const e of graph.edges)
    usedBy.set(e.toSymbolId, (usedBy.get(e.toSymbolId) ?? 0) + 1);
  const importers = new Map<string, string[]>();
  for (const imp of graph.imports) {
    const to = pathById.get(imp.toFileId);
    const from = pathById.get(imp.fromFileId);
    if (to && from) importers.set(to, [...(importers.get(to) ?? []), from]);
  }
  const symbols = graph.symbols.map((s) => ({
    id: s.id,
    fileId: s.fileId,
    name: s.name,
    qualifiedName: s.qualifiedName,
    kind: String(s.kind),
    startLine: s.startLine,
    endLine: s.endLine,
    exported: s.exported,
    usedBy: usedBy.get(s.id) ?? 0,
    words: s.words ?? null,
  }));
  return buildPlan({
    task,
    hints: [],
    files,
    symbols: symbols as never,
    decisions: [],
    importers,
    deadCode: new Map(),
    history: useHistory ? history : [],
  });
}

interface Row {
  sha: string;
  task: string;
  actual: string[];
  predicted: string[];
  hit1: boolean;
  hit3: boolean;
  precision3: number;
  recall8: number;
  confidence: string;
}

const all = git('log', '--no-merges', '--format=%H%x09%s', 'HEAD')
  .split('\n')
  .filter(Boolean)
  .map((l) => {
    const [sha, ...s] = l.split('\t');
    return { sha, subject: s.join('\t') };
  });
/** Source files each commit touched (what the next commits can learn from). */
const touched = new Map<string, string[]>();
for (const c of all) {
  try {
    touched.set(
      c.sha,
      git('show', '--name-only', '--format=', c.sha)
        .split('\n')
        .filter(
          (p) =>
            p && SOURCE.test(p) && !isTestPath(p) && !p.includes('/public/'),
        ),
    );
  } catch {
    touched.set(c.sha, []);
  }
}
const commits = all.filter((c) => !SKIP_TITLE.test(c.subject));

const rows: Row[] = [];
let skipped = 0;
for (const c of commits) {
  if (rows.length >= limit) break;
  let parent: string;
  try {
    parent = git('rev-parse', `${c.sha}^`).trim();
  } catch {
    skipped++;
    continue;
  }
  const changed = git('diff', '--name-status', '--no-renames', parent, c.sha)
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'))
    .filter(
      ([status, path]) =>
        status !== 'A' &&
        SOURCE.test(path) &&
        !isTestPath(path) &&
        !path.includes('/public/'),
    )
    .map(([, path]) => path);
  if (!changed.length || changed.length > maxFiles) {
    skipped++;
    continue;
  }
  const task = taskOf(c.subject);
  // Only what was known before this commit: the commits older than it.
  const older = all
    .slice(all.findIndex((x) => x.sha === c.sha) + 1)
    .map((x) => ({ title: x.subject, paths: touched.get(x.sha) ?? [] }));
  const plan = planFor(task, snapshot(parent), older);
  const predicted = plan.files.map((f) => f.path);
  const actual = new Set(changed);
  const top3 = predicted.slice(0, 3);
  const hits3 = top3.filter((p) => actual.has(p)).length;
  rows.push({
    sha: c.sha.slice(0, 7),
    task,
    actual: changed,
    predicted,
    hit1: !!predicted[0] && actual.has(predicted[0]),
    hit3: hits3 > 0,
    precision3: top3.length ? hits3 / top3.length : 0,
    recall8:
      predicted.slice(0, 8).filter((p) => actual.has(p)).length / actual.size,
    confidence: plan.confidence,
  });
  const r = rows[rows.length - 1];
  console.log(
    `${r.hit1 ? '✓' : r.hit3 ? '~' : '✗'} ${r.sha} ${task.slice(0, 70)}  (${r.actual.length} files; top: ${predicted[0] ?? '—'})`,
  );
}

const avg = (k: 'precision3' | 'recall8') =>
  rows.reduce((n, r) => n + r[k], 0) / (rows.length || 1);
const pct = (x: number) => `${Math.round(x * 100)}%`;
console.log(
  `\n${rows.length} commits scored (${skipped} skipped: new files only, too big, or no parent)`,
);
console.log(
  `  top file is one the commit changed (hit@1): ${pct(rows.filter((r) => r.hit1).length / (rows.length || 1))}`,
);
console.log(
  `  a changed file in the top 3 (hit@3):         ${pct(rows.filter((r) => r.hit3).length / (rows.length || 1))}`,
);
console.log(
  `  share of the top 3 that were right:          ${pct(avg('precision3'))}`,
);
console.log(
  `  share of changed files found in the top 8:   ${pct(avg('recall8'))}`,
);
console.log(
  `  no files predicted:                          ${rows.filter((r) => !r.predicted.length).length}`,
);
// Is "high confidence" really more often right? (It should be.)
for (const level of ['high', 'medium', 'low']) {
  const group = rows.filter((r) => r.confidence === level);
  if (group.length)
    console.log(
      `  confidence ${level.padEnd(6)} ${String(group.length).padStart(3)} commits · hit@3 ${pct(group.filter((r) => r.hit3).length / group.length)}`,
    );
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 2));
