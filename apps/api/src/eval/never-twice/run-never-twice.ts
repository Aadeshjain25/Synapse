/**
 * Never Twice replay: run the PR-bot check on merged changes from local
 * clones and see how often a warning was followed by the bug coming back.
 *
 *   pnpm --filter api eval:never-twice -- <dir of clones> [--per-repo 150]
 *        [--repos grafana.git,sentry.git] [--out never-twice.md]
 *
 * For each first-parent commit on the default branch (older than the
 * lookahead, so there is a future to check) it blames the removed lines at
 * the parent, runs fileWarnings, and labels each warning:
 * - likely true: within LOOKAHEAD_DAYS a later commit reverts this one, or a
 *   bug-fix commit adds one of the removed lines back to the same file;
 * - likely false: neither happened.
 * No AI calls; free to run. "Likely" because history is a proxy for truth:
 * read the examples before quoting the number.
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import {
  addedSet,
  checkablePath,
  fileWarnings,
  meaningfulRemoved,
  NEVER_TWICE_DEFAULTS,
  normalise,
  patchLines,
  type FixCommit,
  type NeverTwiceWarning,
} from '../../modules/pr-bot/never-twice';
import { isBugFix } from '../../modules/review/past-fix-memory';
import { prNumberOf } from '../../modules/review/source';

const run = promisify(execFile);
const LOOKAHEAD_DAYS = 60;
const DAY = 24 * 3600 * 1000;

const arg = (argv: string[], name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

async function git(dir: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', dir, ...args], {
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

interface Commit {
  sha: string;
  parent: string;
  at: Date;
  subject: string;
}

/** Split `git diff` output into per-file patches (old path, new path, hunks). */
function splitDiff(
  diff: string,
): { oldPath: string; path: string; patch: string; added: boolean }[] {
  const files: {
    oldPath: string;
    path: string;
    patch: string;
    added: boolean;
  }[] = [];
  for (const chunk of diff.split(/^diff --git /m).slice(1)) {
    const oldM = /^--- (?:a\/(.+)|\/dev\/null)$/m.exec(chunk);
    const newM = /^\+\+\+ (?:b\/(.+)|\/dev\/null)$/m.exec(chunk);
    const at = chunk.indexOf('\n@@');
    if (!oldM || !newM || at < 0) continue;
    files.push({
      oldPath: oldM[1] ?? '',
      path: newM[1] ?? oldM[1] ?? '',
      patch: chunk.slice(at + 1),
      added: !oldM[1],
    });
  }
  return files;
}

class Repo {
  private bodies = new Map<string, FixCommit>();
  constructor(readonly dir: string) {}

  async commits(limit: number): Promise<Commit[]> {
    const head = (await git(this.dir, ['log', '-1', '--format=%ct'])).trim();
    const until = new Date(Number(head) * 1000 - (LOOKAHEAD_DAYS + 5) * DAY);
    const out = await git(this.dir, [
      'log',
      '--first-parent',
      `--until=${until.toISOString()}`,
      `-n`,
      String(limit),
      '--format=%H%x01%P%x01%ct%x01%s',
    ]);
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, parents, ct, subject] = l.split('\x01');
        return {
          sha,
          parent: parents.split(' ')[0],
          at: new Date(Number(ct) * 1000),
          subject,
        };
      })
      .filter((c) => c.parent);
  }

  async commit(sha: string): Promise<FixCommit> {
    const hit = this.bodies.get(sha);
    if (hit) return hit;
    const out = await git(this.dir, [
      'log',
      '-1',
      '--format=%ct%x01%s%x01%b',
      sha,
    ]);
    const [ct, title, body] = out.split('\x01');
    const c: FixCommit = {
      sha,
      title: title ?? '',
      body: (body ?? '').trim(),
      pr: prNumberOf(title ?? '') ?? null,
      at: new Date(Number(ct) * 1000),
    };
    this.bodies.set(sha, c);
    return c;
  }

  /** Old-side line → commit that last wrote it, at `rev`. */
  async blame(
    rev: string,
    path: string,
    lines: number[],
  ): Promise<Map<number, FixCommit>> {
    const result = new Map<number, FixCommit>();
    if (!lines.length) return result;
    const args = ['blame', '-w', '--porcelain'];
    for (const l of [...new Set(lines)].sort((a, b) => a - b))
      args.push('-L', `${l},${l}`);
    args.push(rev, '--', path);
    let out: string;
    try {
      out = await git(this.dir, args);
    } catch {
      return result;
    }
    for (const raw of out.split('\n')) {
      const m = /^([0-9a-f]{40}) \d+ (\d+)/.exec(raw);
      if (m) result.set(Number(m[2]), await this.commit(m[1]));
    }
    return result;
  }

  /**
   * Did the bug come back? A later commit within the lookahead that reverts
   * `c`, or a bug fix that adds a removed line back to the file.
   */
  async cameBack(
    c: Commit,
    w: NeverTwiceWarning,
  ): Promise<{ how: string; sha: string; subject: string } | null> {
    const until = new Date(c.at.getTime() + LOOKAHEAD_DAYS * DAY).toISOString();
    const reverts = await git(this.dir, [
      'log',
      '--first-parent',
      `${c.sha}..HEAD`,
      `--until=${until}`,
      '--format=%H%x01%s%x01%b%x02',
    ]);
    for (const rec of reverts.split('\x02')) {
      const [sha, subject, body] = rec.trim().split('\x01');
      if (!sha || sha === c.sha) continue;
      if (
        (/^revert\b/i.test(subject ?? '') &&
          (subject ?? '').includes(c.subject.slice(0, 40))) ||
        (body ?? '').includes(c.sha)
      )
        return { how: 'reverted', sha, subject: subject ?? '' };
    }
    for (const r of w.removed.slice(0, 3)) {
      const needle = r.text.trim();
      if (needle.length < 8) continue;
      let out: string;
      try {
        out = await git(this.dir, [
          'log',
          `${c.sha}..HEAD`,
          `--until=${until}`,
          '--format=%H%x01%s',
          '-S',
          needle,
          '--',
          w.path,
        ]);
      } catch {
        continue;
      }
      for (const l of out.split('\n').filter(Boolean)) {
        const [sha, subject] = l.split('\x01');
        if (sha === c.sha || sha === w.fix.sha) continue;
        if (isBugFix(subject) || /^revert\b/i.test(subject))
          return { how: 'fix re-added the line', sha, subject };
      }
    }
    return null;
  }
}

interface Example {
  repo: string;
  sha: string;
  subject: string;
  warning: NeverTwiceWarning;
  came: { how: string; sha: string; subject: string } | null;
}

async function main(argv: string[]) {
  const root = resolve(
    argv.find((a) => !a.startsWith('--') && existsSync(a)) ?? '.',
  );
  const perRepo = Number(arg(argv, 'per-repo') ?? 150);
  const only = arg(argv, 'repos')
    ?.split(/[,\s]+/)
    .filter(Boolean);
  const out = resolve(arg(argv, 'out') ?? 'never-twice.md');
  const repos = readdirSync(root)
    .filter((d) => d.endsWith('.git') && (!only || only.includes(d)))
    .filter((d) => !existsSync(join(root, d, 'shallow')));

  let scanned = 0;
  let warned = 0;
  const examples: Example[] = [];
  for (const name of repos) {
    const repo = new Repo(join(root, name));
    let commits: Commit[];
    try {
      commits = await repo.commits(perRepo);
    } catch (e) {
      console.warn(`${name}: skipped (${String(e).slice(0, 80)})`);
      continue;
    }
    let n = 0;
    for (const c of commits) {
      let diff: string;
      try {
        diff = await git(repo.dir, [
          'diff',
          '--no-color',
          '-M',
          c.parent,
          c.sha,
        ]);
      } catch {
        continue;
      }
      scanned++;
      const files = splitDiff(diff);
      const added = addedSet(files.map((f) => f.patch));
      const warnings: NeverTwiceWarning[] = [];
      for (const f of files) {
        if (f.added || !checkablePath(f.oldPath)) continue;
        const removed = meaningfulRemoved(patchLines(f.patch).removed, added);
        if (!removed.length) continue;
        const blame = await repo.blame(
          c.parent,
          f.oldPath,
          removed.map((r) => r.line),
        );
        warnings.push(
          ...fileWarnings(f.path, f.patch, blame, added, {
            maxAgeDays: NEVER_TWICE_DEFAULTS.maxAgeDays,
            maxWarnings: NEVER_TWICE_DEFAULTS.maxWarnings,
            now: c.at,
          }),
        );
      }
      if (warnings.length) warned++;
      for (const w of warnings.slice(0, NEVER_TWICE_DEFAULTS.maxWarnings))
        examples.push({
          repo: name,
          sha: c.sha,
          subject: c.subject,
          warning: w,
          came: await repo.cameBack(c, w),
        });
      if (++n % 25 === 0) console.log(`${name}: ${n}/${commits.length}`);
    }
  }

  const likelyTrue = examples.filter((e) => e.came);
  const pct = (a: number, b: number) =>
    b ? `${((100 * a) / b).toFixed(1)}%` : '—';
  const line = (e: Example) =>
    `- ${e.repo} ${e.sha.slice(0, 8)} "${e.subject.slice(0, 80)}" · ${e.warning.path} · fix ${e.warning.fix.pr ? `#${e.warning.fix.pr}` : e.warning.fix.sha.slice(0, 8)} "${e.warning.fix.title.slice(0, 70)}" · removed \`${normalise(e.warning.removed[0].text).slice(0, 80)}\`` +
    (e.came
      ? ` → ${e.came.how}: ${e.came.sha.slice(0, 8)} "${e.came.subject.slice(0, 60)}"`
      : '');
  const report = [
    '# Never Twice replay',
    '',
    `Repos: ${repos.join(', ')} · lookahead ${LOOKAHEAD_DAYS} days · no AI`,
    '',
    '| Changes scanned | Changes warned | Warning rate | Warnings | Likely true | Likely true % |',
    '|---|---|---|---|---|---|',
    `| ${scanned} | ${warned} | ${pct(warned, scanned)} | ${examples.length} | ${likelyTrue.length} | ${pct(likelyTrue.length, examples.length)} |`,
    '',
    '"Likely true": the change was reverted, or a bug fix re-added a removed line, within the lookahead. A proxy: read the examples.',
    '',
    '## Likely true (up to 15)',
    ...likelyTrue.slice(0, 15).map(line),
    '',
    '## Likely false (up to 15)',
    ...examples
      .filter((e) => !e.came)
      .slice(0, 15)
      .map(line),
    '',
  ].join('\n');
  writeFileSync(out, report);
  console.log(report.split('\n').slice(0, 8).join('\n'));
  console.log(`\nFull report: ${out}`);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e);
  process.exit(1);
});
