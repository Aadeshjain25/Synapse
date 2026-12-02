/**
 * GitHub ReviewBench (219 PRs, held out: never tune on it).
 *
 *   pnpm --filter api eval:reviewbench -- <ReviewBench checkout>
 *        [--out <run dir>] [--repos <dir>] [--set full|test] [--fetch] [--limit N] [--variants]
 *
 * --fetch first downloads (--fetch-only: download, then stop) each PR's base and head from the benchmark's
 * mirrors (github.com/review-bench/<owner>_<repo>), shallow (depth 50), into
 * --repos (default <checkout>/../reviewbench-repos). Like the official
 * runner, history is shallow, so past-fix memory sees little.
 *
 * Writes <run dir>/findings/<pr key>.json in ReviewBench's judging input
 * format, so its own judge scores them:
 *   npm run judge -- --candidate <run dir>/findings --provider … --model …
 * plus <run dir>/reviews.json ({ url: [{file,line,issue}] }), .details.json
 * and .summary.json like eval:review.
 */
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { repoArgs } from '../args';
import { mapLimit } from '../../modules/review/engine';
import type { ReviewFinding } from '../../modules/review/types';
import {
  arg,
  benchEnv,
  defaultCache,
  flagsFromEnv,
  runBench,
  variants,
  type BenchCase,
} from './runner';

interface Task {
  repo: string;
  pr_number: number;
  pr_url: string;
  base: string;
  head: string;
  title: string;
  body?: string | null;
  nwo: string;
}

const AGENT = 'synapse-v5';
const run = promisify(execFile);

export const prKey = (t: Pick<Task, 'nwo' | 'pr_number' | 'head'>) =>
  `${t.nwo.replace('/', '_')}_${t.pr_number}-${t.head.slice(0, 8)}`;

const mirrorDir = (repos: string, t: Task) =>
  join(repos, `${t.nwo.replace('/', '_')}.git`);

function has(dir: string, sha: string): boolean {
  try {
    execFileSync('git', ['-C', dir, 'cat-file', '-e', `${sha}^{commit}`], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

/** Base and head of one task from its mirror (falls back to the upstream repo). */
async function fetchTask(repos: string, t: Task): Promise<string> {
  const dir = mirrorDir(repos, t);
  if (has(dir, t.base) && has(dir, t.head)) return 'cached';
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['init', '-q', '--bare', dir]);
  }
  const urls = [
    `https://github.com/review-bench/${t.nwo.replace('/', '_')}.git`,
    `${t.repo}.git`,
  ];
  for (const url of urls) {
    try {
      await run(
        'git',
        ['-C', dir, 'fetch', '-q', '--depth=50', url, t.base, t.head],
        { timeout: 15 * 60_000, windowsHide: true },
      );
      if (has(dir, t.base) && has(dir, t.head)) return 'fetched';
    } catch {
      // try the next URL
    }
  }
  return 'missing';
}

async function main() {
  const argv = process.argv.slice(2);
  const [rbPath] = repoArgs(argv, ['--fetch', '--fetch-only', '--variants']);
  if (!rbPath) {
    console.error(
      'Usage: eval:reviewbench -- <ReviewBench checkout> [--out <dir>] [--fetch] [--set full|test]',
    );
    process.exit(1);
  }
  const rb = resolve(rbPath);
  const set = arg(argv, 'set') ?? 'full';
  const tasks = JSON.parse(
    readFileSync(
      set === 'test'
        ? join(rb, 'corpus', 'test', 'test.json')
        : join(rb, 'corpus', 'manifest.json'),
      'utf8',
    ),
  ) as Task[];
  const repos = resolve(
    arg(argv, 'repos') ?? join(dirname(rb), 'reviewbench-repos'),
  );
  const runDir = resolve(arg(argv, 'out') ?? join(dirname(rb), 'runs', AGENT));
  mkdirSync(runDir, { recursive: true });
  const limit = arg(argv, 'limit') ? Number(arg(argv, 'limit')) : undefined;
  const todo = tasks.slice(0, limit ?? tasks.length);

  if (argv.includes('--fetch') || argv.includes('--fetch-only')) {
    let done = 0;
    // One worker per repository, so two tasks never fetch into one dir at once.
    const byRepo = new Map<string, Task[]>();
    for (const t of todo) byRepo.set(t.nwo, [...(byRepo.get(t.nwo) ?? []), t]);
    const status = (
      await mapLimit([...byRepo.values()], 6, async (group) => {
        const out: string[] = [];
        for (const t of group) {
          const s = await fetchTask(repos, t);
          console.log(
            `fetch ${++done}/${todo.length} ${t.nwo}#${t.pr_number}: ${s}`,
          );
          out.push(s);
        }
        return out;
      })
    ).flat();
    console.log(
      `fetched: ${status.filter((s) => s !== 'missing').length}/${todo.length}`,
    );
    if (argv.includes('--fetch-only')) return;
  }

  const cases: BenchCase[] = todo.map((t) => ({
    url: t.pr_url,
    title: t.title,
    body: t.body ?? undefined,
    repoDir: mirrorDir(repos, t),
    base: t.base,
    head: t.head,
  }));
  const byUrl = new Map(todo.map((t) => [t.pr_url, t]));
  const env = benchEnv();
  const base = flagsFromEnv(env);
  const runs = argv.includes('--variants')
    ? variants(base)
    : [{ name: '', flags: base }];
  for (const run of runs) {
    const dir = run.name ? `${runDir}${run.name}` : runDir;
    mkdirSync(join(dir, 'findings'), { recursive: true });
    const out = join(dir, 'reviews.json');
    const summary = await runBench({
      cases,
      out,
      flags: run.flags,
      env,
      cacheDir: defaultCache(runDir),
      format: (_c, findings: ReviewFinding[]) =>
        findings.map((f) => ({ file: f.file, line: f.line, issue: f.issue })),
      writeOut: (all) => {
        writeFileSync(out, JSON.stringify(all, null, 1));
        for (const [url, list] of Object.entries(all)) {
          const t = byUrl.get(url);
          if (!t) continue;
          const findings = (
            list as { file: string; line: number; issue: string }[]
          ).map((f) => ({
            producer: AGENT,
            file: f.file,
            start_line: f.line,
            end_line: f.line,
            message: f.issue,
          }));
          writeFileSync(
            join(dir, 'findings', `${prKey(t)}.json`),
            JSON.stringify(
              {
                pr: {
                  repo: t.repo,
                  pr_number: t.pr_number,
                  base: t.base,
                  head: t.head,
                },
                agent: AGENT,
                findings,
              },
              null,
              1,
            ),
          );
        }
      },
    });
    console.log(JSON.stringify(summary));
    if (process.exitCode === 2) return;
  }
}

void main();
