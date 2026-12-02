/**
 * Dry run on real repositories: reviews each repo's latest merged PRs
 * locally and prints what the bot would post. Nothing is sent to GitHub.
 *
 *   pnpm --filter api eval:live -- <repo dir>[=name] ... [--prs 5] [--out live.md]
 *
 * A PR is a commit on the default branch that GitHub made for it: a squash
 * merge ("Title (#123)") or a merge ("Merge pull request #123"). Its parent
 * is the base, so the diff is exactly the PR's. Trivial PRs (docs, lockfiles,
 * formatting only) are skipped the way the bot skips them, and counted.
 *
 * Report: comments/PR, crashes, ₹/review, and 3 example comments per repo.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { repoArgs } from '../args';
import { reviewable } from '../../modules/review/engine';
import { parseUnifiedDiff } from '../../modules/mcp/diff';
import { prNumberOf } from '../../modules/review/source';
import {
  arg,
  benchEnv,
  defaultCache,
  flagsFromEnv,
  runBench,
  type BenchCase,
} from './runner';
import type { ReviewResult } from '../../modules/review/types';

const git = (dir: string, args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });

/** No code change: docs, lockfiles, or whitespace only. */
export function isTrivial(diff: string): boolean {
  const files = parseUnifiedDiff(diff);
  const code = files.filter(
    (f) =>
      reviewable(f) &&
      !/\.(md|mdx|txt|rst)$|(^|\/)(docs?|\.changeset)\//i.test(
        f.newPath ?? f.oldPath ?? '',
      ),
  );
  if (!code.length) return true;
  const squash = (s: string) => s.replace(/\s+/g, '');
  return code.every((f) => {
    const a = f.added.map((x) => squash(x.text)).join('');
    const r = f.removed.map((x) => squash(x.text)).join('');
    return a === r;
  });
}

interface LivePr extends BenchCase {
  repo: string;
  skipped?: string;
}

function latestPrs(dir: string, name: string, n: number): LivePr[] {
  const ref = (() => {
    for (const r of ['HEAD', 'main', 'master', 'next'])
      try {
        git(dir, ['rev-parse', '--verify', '-q', r]);
        return r;
      } catch {
        /* next */
      }
    return 'HEAD';
  })();
  const log = git(dir, [
    'log',
    ref,
    '--first-parent',
    '-n400',
    '--format=%H%x01%P%x01%s',
  ]);
  const out: LivePr[] = [];
  for (const line of log.split('\n').filter(Boolean)) {
    const [sha, parents, subject] = line.split('\x01');
    const pr = prNumberOf(subject);
    if (!pr || /^(chore\(release\)|release|version|bump)/i.test(subject))
      continue;
    const parent = parents.split(' ')[0];
    if (!parent) continue;
    const diff = git(dir, ['diff', '--no-color', '-M', `${parent}..${sha}`]);
    const url = `${name}#${pr}`;
    const c: LivePr = {
      url,
      title: subject.replace(/^Merge pull request #\d+ from \S+\s*/, ''),
      repo: name,
      repoDir: dir,
      base: parent,
      head: sha,
    };
    if (isTrivial(diff)) {
      c.skipped = 'trivial';
      out.push(c);
      continue;
    }
    out.push(c);
    if (out.filter((x) => !x.skipped).length >= n) break;
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const repos = repoArgs(argv);
  if (!repos.length) {
    console.error(
      'Usage: eval:live -- <repo dir>[=name] ... [--prs 5] [--out live.md]',
    );
    process.exit(1);
  }
  const n = Number(arg(argv, 'prs') ?? 5);
  const out = resolve(arg(argv, 'out') ?? 'live-review.md');
  const env = benchEnv();
  const flags = flagsFromEnv(env);
  const report: string[] = [
    '# Synapse review: dry run on real repositories',
    '',
  ];
  const table: string[] = [
    '| Repo | PRs reviewed | Trivial skipped | Comments/PR | Crashes | ₹/review |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  const examples: string[] = [];
  for (const spec of repos) {
    const [dirArg, nameArg] = spec.split('=');
    const dir = resolve(dirArg);
    const name = nameArg || basename(dir).replace(/\.git$/, '');
    const prs = latestPrs(dir, name, n);
    const todo = prs.filter((p) => !p.skipped);
    const file = join(dirname(out), `live-${name.replace(/\W+/g, '_')}.json`);
    const summary = await runBench({
      cases: todo,
      out: file,
      flags,
      env,
      cacheDir: defaultCache(out),
      format: (_c, findings) => findings,
    });
    if (process.exitCode === 2) break;
    table.push(
      `| ${name} | ${summary.prs} | ${prs.length - todo.length} | ${summary.commentsPerPr.toFixed(1)} | ${summary.crashes.length} | ${summary.inrPerReview.toFixed(2)} |`,
    );
    const details = JSON.parse(
      readFileSync(file.replace(/\.json$/, '.details.json'), 'utf8'),
    ) as Record<string, { result?: ReviewResult; crash?: string }>;
    const all = todo.flatMap((c) =>
      (details[c.url]?.result?.findings ?? []).map((f) => ({ c, f })),
    );
    examples.push(`## ${name}`, '');
    if (!all.length) examples.push('_No comments on these PRs._', '');
    for (const { c, f } of all.slice(0, 3)) {
      examples.push(
        `**${c.url}** ${c.title}  `,
        `\`${f.file}:${f.line}\` (${f.severity}, ${f.origin})  `,
        `> \`${f.quote.slice(0, 150)}\`  `,
        '',
        f.issue,
        ...(f.suggestion ? ['', '```suggestion', f.suggestion, '```'] : []),
        '',
      );
    }
  }
  report.push(...table, '', ...examples);
  writeFileSync(out, report.join('\n'));
  console.log(report.join('\n'));
}

void main();
