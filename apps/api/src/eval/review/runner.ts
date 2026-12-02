import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { reviewPullRequest } from '../../modules/review/engine';
import {
  describeFlags,
  FLAG_ENV,
  flagsFromEnv,
  limitsFromEnv,
  modelsFromEnv,
  type ReviewFlags,
} from '../../modules/review/flags';
import {
  DiskCachedClient,
  GeminiClient,
  QuotaExhaustedError,
  type LlmClient,
} from '../../modules/review/llm';
import { CostMeter } from '../../modules/review/pricing';
import {
  DiffOnlySource,
  GitReviewSource,
  type ReviewSource,
} from '../../modules/review/source';
import type { ReviewFinding, ReviewResult } from '../../modules/review/types';

/** One PR to review, from any benchmark. */
export interface BenchCase {
  url: string;
  title: string;
  body?: string;
  /** Unified diff (used when no repository is available). */
  diff?: string;
  /** Local git dir holding base and head, if fetched. */
  repoDir?: string;
  base?: string;
  head?: string;
}

export function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** KEY=value lines (BENCH_ENV, default Desktop/synapse/.env.bench); never printed. */
export function loadEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [
          l.slice(0, i).trim(),
          l
            .slice(i + 1)
            .trim()
            .replace(/^['"]|['"]$/g, ''),
        ];
      }),
  );
}

export function benchEnv(): Record<string, string | undefined> {
  const file =
    process.env.BENCH_ENV ||
    join(homedir(), 'Desktop', 'synapse', '.env.bench');
  // Process env wins over the file, so `REVIEW_VERIFIER=0 pnpm eval:review` works.
  return { ...loadEnvFile(file), ...process.env };
}

/** git, retried once: a concurrent git process can make one call fail. */
const git = (dir: string, args: string[]): string => {
  const run = () =>
    execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  try {
    return run();
  } catch {
    return run();
  }
};

/** The PR as GitHub shows it: merge-base(base, head)..head. */
export function prepareSource(c: BenchCase): {
  source: ReviewSource;
  diff: string;
  note: string;
} {
  if (c.repoDir && c.base && c.head && existsSync(c.repoDir)) {
    try {
      let mergeBase = c.base;
      try {
        // Shallow clones (ReviewBench mirrors) may not reach a merge base.
        mergeBase =
          git(c.repoDir, ['merge-base', c.base, c.head]).trim() || c.base;
      } catch {
        mergeBase = c.base;
      }
      const diff = git(c.repoDir, [
        'diff',
        '--no-color',
        '-M',
        `${mergeBase}..${c.head}`,
      ]);
      return {
        source: new GitReviewSource(c.repoDir, mergeBase, c.head),
        diff,
        note: 'git',
      };
    } catch (e) {
      // The repository is there but git failed (low memory, a lock): fail
      // the PR so a resume redoes it, never silently review it diff-only.
      throw new Error(`git failed on ${c.repoDir}: ${String(e).slice(0, 300)}`);
    }
  }
  if (!c.diff) throw new Error(`No repository and no diff for ${c.url}`);
  return { source: new DiffOnlySource(), diff: c.diff, note: 'diff-only' };
}

export interface RunOptions {
  cases: BenchCase[];
  out: string;
  flags: ReviewFlags;
  env: Record<string, string | undefined>;
  cacheDir: string;
  /** How a finding is written to the output file. */
  format: (c: BenchCase, findings: ReviewFinding[]) => unknown;
  /** Write the output (default: one JSON object keyed by url). */
  writeOut?: (all: Record<string, unknown>) => void;
  limit?: number;
}

export interface RunSummary {
  flags: string;
  models: { finder: string; verifier: string };
  prs: number;
  comments: number;
  commentsPerPr: number;
  inrPerReview: number;
  inputTokensPerReview: number;
  outputTokensPerReview: number;
  callsPerReview: number;
  errors: number;
  crashes: string[];
  sources: Record<string, number>;
}

export function makeClient(
  env: Record<string, string | undefined>,
  cacheDir: string,
): LlmClient {
  const key = env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set (env or .env.bench)');
  const gemini = new GeminiClient({
    apiKey: key,
    rpm: Number(env.REVIEW_RPM || env.RPM || 15),
    thinking: env.REVIEW_THINKING || undefined,
  });
  return new DiskCachedClient(gemini, cacheDir);
}

/**
 * Reviews every case with the given flags, resuming from `out`. Details
 * (all findings, cost, stats) go to `<out>.details.json`, totals to
 * `<out>.summary.json`.
 */
export async function runBench(opts: RunOptions): Promise<RunSummary> {
  const models = modelsFromEnv(opts.env);
  const limits = limitsFromEnv(opts.env);
  const detailsFile = opts.out.replace(/\.json$/, '') + '.details.json';
  const reviews = (
    existsSync(opts.out) ? JSON.parse(readFileSync(opts.out, 'utf8')) : {}
  ) as Record<string, unknown>;
  const details: Record<
    string,
    { result: ReviewResult; source: string } | { crash: string }
  > = existsSync(detailsFile)
    ? (JSON.parse(readFileSync(detailsFile, 'utf8')) as Record<
        string,
        { result: ReviewResult; source: string } | { crash: string }
      >)
    : {};
  const llm = makeClient(opts.env, opts.cacheDir);
  const save = () => {
    if (opts.writeOut) opts.writeOut(reviews);
    else writeFileSync(opts.out, JSON.stringify(reviews, null, 1));
    writeFileSync(detailsFile, JSON.stringify(details, null, 1));
  };
  console.log(
    `Flags: ${describeFlags(opts.flags)} | finder ${models.finder} | verifier ${models.verifier} → ${opts.out}`,
  );
  const todo = opts.cases.slice(0, opts.limit ?? opts.cases.length);
  let quota = false;
  for (const [i, c] of todo.entries()) {
    // Resume: skip finished PRs, retry ones that crashed last time.
    const prior = details[c.url];
    if (reviews[c.url] !== undefined && !(prior && 'crash' in prior)) continue;
    try {
      const { source, diff, note } = prepareSource(c);
      const result = await reviewPullRequest({
        pr: { title: c.title, body: c.body, files: [] },
        diff,
        source,
        llm,
        models,
        flags: opts.flags,
        limits,
        meter: new CostMeter(opts.env),
      });
      reviews[c.url] = opts.format(c, result.findings);
      details[c.url] = { result, source: note };
      console.log(
        `${i + 1}/${todo.length} ${c.url.replace('https://github.com/', '')}: ${result.findings.length} comments ` +
          `(${result.stats.candidates} candidates, ${result.stats.reviewedFiles} files, ₹${result.cost.inr.toFixed(2)}, ${note}${result.stats.errors.length ? `, ${result.stats.errors.length} errors` : ''})`,
      );
    } catch (e) {
      if (e instanceof QuotaExhaustedError) {
        console.error(
          `${e.message}. Saved; run the same command again to resume.`,
        );
        quota = true;
        break;
      }
      // A crash is recorded (and reported), and the PR gets no comments.
      const msg = String((e as Error).stack ?? e).slice(0, 500);
      details[c.url] = { crash: msg };
      reviews[c.url] = opts.format(c, []);
      console.error(
        `${i + 1}/${todo.length} ${c.url}: CRASH ${msg.split('\n')[0]}`,
      );
    }
    save();
  }
  save();
  const summary = summarize(opts.cases, reviews, details, opts.flags, models);
  writeFileSync(
    opts.out.replace(/\.json$/, '') + '.summary.json',
    JSON.stringify(summary, null, 1),
  );
  if (quota) process.exitCode = 2;
  return summary;
}

export function summarize(
  cases: BenchCase[],
  reviews: Record<string, unknown>,
  details: Record<
    string,
    { result: ReviewResult; source: string } | { crash: string }
  >,
  flags: ReviewFlags,
  models: { finder: string; verifier: string },
): RunSummary {
  let prs = 0,
    comments = 0,
    inr = 0,
    inTok = 0,
    outTok = 0,
    calls = 0,
    errors = 0;
  const crashes: string[] = [];
  const sources: Record<string, number> = {};
  for (const c of cases) {
    const d = details[c.url];
    if (!d) continue;
    prs++;
    if ('crash' in d) {
      crashes.push(c.url);
      continue;
    }
    comments += d.result.findings.length;
    inr += d.result.cost.inr;
    inTok += d.result.cost.inputTokens;
    outTok += d.result.cost.outputTokens;
    calls += d.result.cost.calls;
    errors += d.result.stats.errors.length;
    const s = d.source.split(' ')[0];
    sources[s] = (sources[s] ?? 0) + 1;
  }
  const n = Math.max(1, prs);
  return {
    flags: describeFlags(flags),
    models,
    prs,
    comments,
    commentsPerPr: comments / n,
    inrPerReview: inr / n,
    inputTokensPerReview: inTok / n,
    outputTokensPerReview: outTok / n,
    callsPerReview: calls / n,
    errors,
    crashes,
    sources,
  };
}

/** `--variants`: all on, then each flag off on its own. */
export function variants(
  base: ReviewFlags,
): { name: string; flags: ReviewFlags }[] {
  const list = [{ name: '', flags: base }];
  for (const key of Object.keys(FLAG_ENV) as (keyof ReviewFlags)[])
    list.push({
      name: `-${FLAG_ENV[key]
        .replace(/^REVIEW_/, '')
        .toLowerCase()
        .replace(/_/g, '-')}-off`,
      flags: { ...base, [key]: false },
    });
  return list;
}

export function defaultCache(out: string) {
  return join(dirname(out), '.llm-cache');
}

export { flagsFromEnv };
