/**
 * Builds "issue → code" cases from a clone: commits that close an issue,
 * the issue's text from GitHub (bug reports only), and the lines each fix
 * changed. Cached to a JSON file so the eval itself runs offline.
 *
 *   pnpm --filter api eval:issues:fetch -- <clone-dir> <owner/name> [--max 60] [--out cases.json]
 *
 * GitHub allows 60 unauthenticated requests an hour (one per issue here);
 * set GITHUB_TOKEN for more.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { repoArgs } from '../args';
import {
  fixCommits,
  fixedLines,
  isBugIssue,
  type IssueCase,
} from './issue-cases';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

interface GhIssue {
  number: number;
  title: string;
  body: string | null;
  labels: ({ name?: string } | string)[];
  state: string;
  pull_request?: unknown;
}

async function getIssue(repo: string, n: number): Promise<GhIssue | null> {
  const token = process.env.GITHUB_TOKEN;
  const res = await fetch(`https://api.github.com/repos/${repo}/issues/${n}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'synapse-eval',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw new Error(`GitHub ${res.status} for #${n}`);
  return (await res.json()) as GhIssue;
}

async function main(): Promise<void> {
  const [dirRaw, repo] = repoArgs(process.argv.slice(2));
  if (!dirRaw || !repo?.includes('/')) {
    console.error(
      'usage: eval:issues:fetch -- <clone-dir> <owner/name> [--max 60] [--out cases.json]',
    );
    process.exit(1);
  }
  const dir = resolve(dirRaw);
  const max = Number(arg('max', '60'));
  const out = arg('out', `issue-cases.${repo.replace('/', '-')}.json`);
  // Resume: issues already looked at aren't fetched again.
  const known: { cases: IssueCase[]; skipped: number[] } = existsSync(out)
    ? (JSON.parse(readFileSync(out, 'utf8')) as {
        cases: IssueCase[];
        skipped: number[];
      })
    : { cases: [], skipped: [] };
  const seen = new Set([...known.cases.map((c) => c.issue), ...known.skipped]);

  const fixes = fixCommits(dir, repo, 5000);
  console.log(
    `${fixes.size} issues closed by commits; ${seen.size} already checked`,
  );
  let asked = 0;
  for (const [n, fix] of fixes) {
    if (seen.has(n)) continue;
    if (asked >= max) break;
    const files = fixedLines(dir, fix.parent, fix.sha);
    // Nothing to find (docs, config) or a sweeping change: not a fair case.
    if (!files.length || files.length > 8) {
      known.skipped.push(n);
      continue;
    }
    asked++;
    let issue: GhIssue | null;
    try {
      issue = await getIssue(repo, n);
    } catch (error) {
      console.warn(`stopping: ${String(error)}`);
      break;
    }
    const labels = (issue?.labels ?? []).map((l) =>
      typeof l === 'string' ? l : (l.name ?? ''),
    );
    if (
      !issue ||
      issue.pull_request ||
      issue.state !== 'closed' ||
      !isBugIssue({ title: issue.title, labels })
    ) {
      known.skipped.push(n);
      continue;
    }
    known.cases.push({
      repo,
      issue: n,
      title: issue.title,
      body: (issue.body ?? '').slice(0, 6000),
      labels,
      sha: fix.sha,
      parent: fix.parent,
      files,
    });
    console.log(
      `#${n} ${issue.title.slice(0, 80)} → ${files.map((f) => f.path).join(', ')}`,
    );
  }
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify(known, null, 2));
  console.log(`${known.cases.length} cases in ${out}`);
}

if (require.main === module) void main();
