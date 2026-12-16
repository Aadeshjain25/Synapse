/**
 * "Issue → code" eval: give Ask's engine a closed bug report, and score what
 * it points at against the lines the fix really changed.
 *
 *   pnpm --filter api eval:issues -- <clone-dir> <cases.json> [--out report.json]
 *
 * For each case the code graph is rebuilt at the fix's parent (the code the
 * report was about). Scores:
 *  - file@k: a fixed file is in the engine's top k (random baseline beside);
 *  - function@3: a function the engine lists for its top 3 files (what Ask
 *    shows the model) contains changed lines;
 *  - lines: Ask's shown range for the top file's first function, focused on
 *    the report's words, overlaps the fix, against just its first 30 lines;
 *  - focus (oracle): for every long function (over 30 lines) the fix
 *    changed, as if the answer had named it: does the focused range hit the
 *    changed lines more often than its first 30 lines?
 * No database, no LLM.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { buildPlan } from '../../modules/mcp/plan';
import {
  focusLines,
  reportText,
  reportWords,
} from '../../modules/public-repos/answer-check';
import { isRankableSource } from '../cases';
import { historyAt, snapshotAt, type Snapshot } from '../engine';
import {
  EmbeddingCache,
  geminiEmbedder,
  localEmbedder,
  semanticList,
  type EmbedStats,
} from '../../modules/mcp/semantic';
import { benchEnv } from '../review/runner';
import { repoArgs } from '../args';
import { randomHit } from '../mistakes/run-locate';
import { isFixable, overlaps, type IssueCase } from './issue-cases';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

interface Score {
  issue: number;
  title: string;
  expected: string[];
  ranked: string[];
  file1: boolean;
  file3: boolean;
  file5: boolean;
  random1: number;
  random3: number;
  function3: boolean;
  /** The top file's first listed function contains the fix. */
  shownIsFixed: boolean;
  /** Long fixed functions: [focused range hit, first 30 lines hit] each. */
  oracle: [boolean, boolean][];
  focusHit: boolean;
  headHit: boolean;
  shown?: { path: string; symbol: string; focus: [number, number] };
}

/** The report as Ask receives it: title and body, template dropped. */
export function questionOf(c: Pick<IssueCase, 'title' | 'body'>): string {
  return `${c.title}\n${reportText(c.body)}`.slice(0, 3000);
}

/** path → files whose code uses something defined in it. */
export function fileCallersOf(snap: Snapshot): Map<string, string[]> {
  const pathOf = new Map(snap.files.map((f) => [f.id, f.path]));
  const out = new Map<string, Set<string>>();
  for (const sym of snap.symbols) {
    const path = pathOf.get(sym.fileId);
    const from = snap.callers.get(sym.id);
    if (!path || !from) continue;
    const set = out.get(path) ?? new Set<string>();
    for (const c of from) if (c !== path) set.add(c);
    out.set(path, set);
  }
  return new Map([...out].map(([p, s]) => [p, [...s]]));
}

export function scoreIssue(
  dir: string,
  c: IssueCase,
  opts: { snap?: Snapshot; semantic?: string[] } = {},
): Score | null {
  const snap = opts.snap ?? snapshotAt(dir, c.parent);
  const existing = new Set(snap.files.map((f) => f.path));
  const fixed = new Map(
    c.files
      .filter((f) => existing.has(f.path) && isFixable(f.path))
      .map((f) => [f.path, f.ranges]),
  );
  if (!fixed.size) return null;
  const question = questionOf(c);
  const plan = buildPlan({
    task: question,
    hints: [],
    files: snap.files,
    symbols: snap.symbols,
    decisions: [],
    importers: snap.importers,
    deadCode: new Map(),
    history: historyAt(dir, c.parent),
    semantic: opts.semantic,
    semanticWeight: process.env.SEMANTIC_WEIGHT
      ? Number(process.env.SEMANTIC_WEIGHT)
      : undefined,
    semanticGate: process.env.SEMANTIC_GATE
      ? Number(process.env.SEMANTIC_GATE)
      : undefined,
    fileCallers: process.env.CALLERS_WEIGHT ? fileCallersOf(snap) : undefined,
    callersWeight: process.env.CALLERS_WEIGHT
      ? Number(process.env.CALLERS_WEIGHT)
      : undefined,
    limit: 10,
  });
  const ranked = plan.files.map((f) => f.path);
  const hitAt = (k: number) => ranked.slice(0, k).some((p) => fixed.has(p));
  const sources = snap.files.filter((f) => isRankableSource(f.path)).length;

  // What Ask sends the model: up to 3 functions per top file.
  const listed = plan.files
    .slice(0, 3)
    .flatMap((f) => f.symbols.slice(0, 3).map((s) => ({ path: f.path, s })));
  const contains = (path: string, s: { startLine: number; endLine: number }) =>
    overlaps(s, fixed.get(path) ?? []);
  const function3 = listed.some(({ path, s }) => contains(path, s));

  // The range Ask would show for the top file's first function.
  const top = plan.files[0];
  const first = top?.symbols[0];
  let focusHit = false;
  let headHit = false;
  let shownIsFixed = false;
  let shown: Score['shown'];
  if (top && first) {
    const lines = (snap.contents.get(top.path) ?? '').split('\n');
    const focus = focusLines(lines, first, reportWords(question));
    const head = {
      startLine: first.startLine,
      endLine: Math.min(first.endLine, first.startLine + 29),
    };
    const ranges = fixed.get(top.path) ?? [];
    shownIsFixed = contains(top.path, first);
    focusHit = overlaps(focus, ranges);
    headHit = overlaps(head, ranges);
    shown = {
      path: top.path,
      symbol: first.qualifiedName,
      focus: [focus.startLine, focus.endLine],
    };
  }
  // Oracle: the answer named the right function. Long ones only (shorter
  // ones are shown whole either way).
  const words = reportWords(question);
  const oracle: [boolean, boolean][] = [];
  for (const [path, ranges] of fixed) {
    const fileId = snap.files.find((f) => f.path === path)?.id;
    const lines = (snap.contents.get(path) ?? '').split('\n');
    for (const s of snap.symbols) {
      if (s.fileId !== fileId || s.endLine - s.startLine + 1 <= 30) continue;
      if (s.kind !== 'FUNCTION' && s.kind !== 'METHOD') continue;
      if (!overlaps(s, ranges)) continue;
      const focus = focusLines(lines, s, words);
      const head = { startLine: s.startLine, endLine: s.startLine + 29 };
      oracle.push([overlaps(focus, ranges), overlaps(head, ranges)]);
      if (process.env.FOCUS_VARIANTS) {
        const v = (r: { startLine: number; endLine: number }) =>
          `${overlaps(r, ranges) ? 1 : 0}:${r.endLine - r.startLine + 1}`;
        console.log(
          'variant',
          v(focusLines(lines, s, words)),
          v(focusLines(lines, s, words, { size: 30, trim: false })),
          v(focusLines(lines, s, words, { size: 30 })),
          v(head),
          v({ startLine: s.startLine, endLine: s.startLine + 15 }),
        );
      }
    }
  }
  return {
    oracle,
    issue: c.issue,
    title: c.title,
    expected: [...fixed.keys()],
    ranked: ranked.slice(0, 5),
    file1: hitAt(1),
    file3: hitAt(3),
    file5: hitAt(5),
    random1: randomHit(sources, fixed.size, 1),
    random3: randomHit(sources, fixed.size, 3),
    function3,
    shownIsFixed,
    focusHit,
    headHit,
    shown,
  };
}

const pct = (n: number, d: number) =>
  d ? `${((100 * n) / d).toFixed(1)}%` : 'n/a';

async function main(): Promise<void> {
  const [dirRaw, casesPath] = repoArgs(process.argv.slice(2));
  if (!dirRaw || !casesPath) {
    console.error(
      'usage: eval:issues -- <clone-dir> <cases.json> [--out report.json]',
    );
    process.exit(1);
  }
  const dir = resolve(dirRaw);
  const { cases } = JSON.parse(readFileSync(casesPath, 'utf8')) as {
    cases: IssueCase[];
  };
  // SEMANTIC_SEARCH=1: add the embeddings list (Gemini, cached on disk).
  const env = benchEnv();
  const semanticOn = !!env.SEMANTIC_SEARCH && env.SEMANTIC_SEARCH !== '0';
  // EMBED_PROVIDER=gemini uses the API (free tier: ~100 texts a minute);
  // the default is a local model.
  const embedder = !semanticOn
    ? null
    : env.EMBED_PROVIDER !== 'gemini'
      ? localEmbedder({
          model: env.EMBED_MODEL || undefined,
          log: (l) => console.log(l),
        })
      : env.GEMINI_API_KEY
        ? geminiEmbedder({
            apiKey: env.GEMINI_API_KEY,
            model: env.EMBED_MODEL || undefined,
            dims: env.EMBED_DIMS ? Number(env.EMBED_DIMS) : undefined,
            requestsPerMinute: env.EMBED_RPM
              ? Number(env.EMBED_RPM)
              : undefined,
            log: (l) => console.log(l),
          })
        : null;
  if (semanticOn && !embedder) {
    console.error('EMBED_PROVIDER=gemini needs GEMINI_API_KEY');
    process.exit(1);
  }
  const cache = embedder
    ? new EmbeddingCache(
        env.EMBED_CACHE ||
          resolve(
            dir,
            '..',
            '.embed-cache',
            `${embedder.model.replace(/[^\w.-]+/g, '_')}-${embedder.dims}.jsonl`,
          ),
      )
    : null;
  if (cache)
    console.log(
      `semantic search on: ${embedder?.model}, ${embedder?.dims} dims, ${cache.size} cached vectors`,
    );
  const stats: EmbedStats = { cached: 0, embedded: 0 };
  const queryMs: number[] = [];
  const semAlone: [boolean, boolean][] = [];

  const scores: Score[] = [];
  for (const c of cases) {
    let s: Score | null;
    if (embedder) {
      const snap = snapshotAt(dir, c.parent);
      const semantic = await semanticList(
        embedder,
        cache,
        questionOf(c).slice(0, Number(env.SEMANTIC_QUERY_CHARS || 3000)),
        snap.files,
        snap.symbols,
        stats,
      );
      // Query-time cost: embed the report (cached after the first run, so
      // timed separately with a fresh call) and rank.
      const t = Date.now();
      await embedder.embed(
        [questionOf(c).slice(0, Number(env.SEMANTIC_QUERY_CHARS || 3000))],
        'query',
      );
      queryMs.push(Date.now() - t);
      s = scoreIssue(dir, c, { snap, semantic });
      // The vector list alone, before fusion: does meaning find the file?
      if (s) {
        const fixed = new Set(s.expected);
        semAlone.push([
          semantic.slice(0, 1).some((p) => fixed.has(p)),
          semantic.slice(0, 3).some((p) => fixed.has(p)),
        ]);
      }
    } else s = scoreIssue(dir, c);
    if (!s) continue;
    scores.push(s);
    const mark = (b: boolean) => (b ? '✓' : '·');
    console.log(
      `#${c.issue} file@1 ${mark(s.file1)} @3 ${mark(s.file3)} fn@3 ${mark(s.function3)} lines ${mark(s.focusHit)}  ${c.title.slice(0, 70)}`,
    );
  }
  const n = scores.length;
  const count = (f: (s: Score) => boolean) => scores.filter(f).length;
  const sum = (f: (s: Score) => number) => scores.reduce((a, s) => a + f(s), 0);
  const onFixed = scores.filter((s) => s.shownIsFixed);
  const oracle = scores.flatMap((s) => s.oracle);
  console.log(`\n${n} bug reports`);
  console.log(
    `file@1 ${pct(
      count((s) => s.file1),
      n,
    )} (random ${pct(
      sum((s) => s.random1),
      n,
    )})`,
  );
  console.log(
    `file@3 ${pct(
      count((s) => s.file3),
      n,
    )} (random ${pct(
      sum((s) => s.random3),
      n,
    )})`,
  );
  console.log(
    `file@5 ${pct(
      count((s) => s.file5),
      n,
    )}`,
  );
  console.log(
    `function@3 ${pct(
      count((s) => s.function3),
      n,
    )}`,
  );
  console.log(
    `shown lines hit the fix: focused ${pct(
      count((s) => s.focusHit),
      n,
    )}, first 30 lines ${pct(
      count((s) => s.headHit),
      n,
    )}`,
  );
  console.log(
    `  when the shown function is the fixed one (${onFixed.length}): focused ${pct(onFixed.filter((s) => s.focusHit).length, onFixed.length)}, first 30 lines ${pct(onFixed.filter((s) => s.headHit).length, onFixed.length)}`,
  );
  console.log(
    `focus (answer named the fixed function; ${oracle.length} long ones): focused ${pct(oracle.filter(([f]) => f).length, oracle.length)}, first 30 lines ${pct(oracle.filter(([, h]) => h).length, oracle.length)}`,
  );
  if (embedder) {
    const sorted = [...queryMs].sort((a, b) => a - b);
    const p = (q: number) =>
      sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
    console.log(
      `vectors alone (no fusion): file@1 ${pct(semAlone.filter(([a]) => a).length, semAlone.length)}, file@3 ${pct(semAlone.filter(([, b]) => b).length, semAlone.length)}`,
    );
    console.log(
      `semantic: ${stats.embedded} chunks embedded now, ${stats.cached} from cache; query embedding p50 ${p(0.5)} ms, p90 ${p(0.9)} ms`,
    );
  }
  const out = arg('out', '');
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, JSON.stringify(scores, null, 2));
  }
}

if (require.main === module)
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
