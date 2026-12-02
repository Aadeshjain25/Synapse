/**
 * Review benchmark (Martian offline set or any cases.json in that format).
 *
 *   pnpm --filter api eval:review -- <cases.json> [--out reviews-v5.json]
 *        [--meta prs.json] [--repos <dir of bare clones>] [--limit N] [--variants]
 *
 * Writes what Downloads/synapse-bench/run.mjs reads:
 *   { "<pr url>": [{ "file", "line", "issue" }] }
 * plus <out>.details.json (every finding, cost and stats per PR) and
 * <out>.summary.json (comments/PR, ₹/review, tokens, crashes).
 *
 * Flags: REVIEW_CONTEXT, REVIEW_PER_FILE, REVIEW_VERIFIER, REVIEW_SECURITY_PASS,
 * REVIEW_CONCURRENCY_PASS, REVIEW_PAST_FIXES, REVIEW_DROPPED_GUARDS (=0 turns
 * one off). --variants runs all-on, then each flag off alone, writing
 * <out>-<flag>-off.json next to <out>. Model calls are cached on disk
 * (<out dir>/.llm-cache), so the variants only pay for calls that differ.
 *
 * Repositories: --meta maps each PR url to { repo, base, head } (fetched from
 * the GitHub API) and --repos holds bare clones named after the repo
 * (keycloak.git, …). Defaults: <cases dir>/../meta/prs.json and
 * <cases dir>/../repos. A PR without a clone is reviewed from its diff only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { repoArgs } from '../args';
import {
  arg,
  benchEnv,
  defaultCache,
  flagsFromEnv,
  runBench,
  variants,
  type BenchCase,
} from './runner';

interface MartianCase {
  url: string;
  title: string;
  diff: string;
}

interface PrMeta {
  repo: string;
  base: string;
  head: string;
}

async function main() {
  const argv = process.argv.slice(2);
  const [casesPath] = repoArgs(argv, ['--variants']);
  if (!casesPath) {
    console.error(
      'Usage: eval:review -- <cases.json> [--out reviews-v5.json] [--variants]',
    );
    process.exit(1);
  }
  const casesFile = resolve(casesPath);
  const root = dirname(dirname(casesFile));
  const out = resolve(
    arg(argv, 'out') ?? join(dirname(casesFile), 'reviews-v5.json'),
  );
  const metaFile = resolve(arg(argv, 'meta') ?? join(root, 'meta', 'prs.json'));
  const reposDir = resolve(arg(argv, 'repos') ?? join(root, 'repos'));
  const meta = (
    existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')) : {}
  ) as Record<string, PrMeta>;
  const raw = JSON.parse(readFileSync(casesFile, 'utf8')) as MartianCase[];
  const cases: BenchCase[] = raw.map((c) => {
    const m = meta[c.url];
    const repoDir = m
      ? join(reposDir, `${m.repo.split('/')[1]}.git`)
      : undefined;
    return {
      url: c.url,
      title: c.title,
      diff: c.diff,
      repoDir,
      base: m?.base,
      head: m?.head,
    };
  });
  const env = benchEnv();
  const limit = arg(argv, 'limit') ? Number(arg(argv, 'limit')) : undefined;
  const format = (
    _c: BenchCase,
    findings: { file: string; line: number; issue: string }[],
  ) => findings.map((f) => ({ file: f.file, line: f.line, issue: f.issue }));
  const base = flagsFromEnv(env);
  const runs = argv.includes('--variants')
    ? variants(base)
    : [{ name: '', flags: base }];
  for (const run of runs) {
    const file = run.name ? out.replace(/\.json$/, `${run.name}.json`) : out;
    const summary = await runBench({
      cases,
      out: file,
      flags: run.flags,
      env,
      cacheDir: defaultCache(out),
      format,
      limit,
    });
    console.log(JSON.stringify(summary));
    if (process.exitCode === 2) return; // quota: stop, resume later
  }
}

void main();
