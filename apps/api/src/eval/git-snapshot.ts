import { execFileSync, spawnSync } from 'node:child_process';

import type { CommitInfo } from './cases';

const MAX_FILE_BYTES = 1024 * 1024;
const git = (dir: string, args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });

/**
 * Commits reachable from `ref`, newest first, with the paths each changed.
 * Merge commits are listed with their parents so callers can skip them.
 */
export function commits(dir: string, ref: string, max: number): CommitInfo[] {
  const out = git(dir, [
    'log',
    ref,
    `-n${max}`,
    '--name-only',
    '--format=%x00%H%x01%P%x01%s',
  ]);
  const list: CommitInfo[] = [];
  for (const block of out.split('\0').slice(1)) {
    const [head, ...rest] = block.split('\n');
    const [sha, parents, subject] = head.split('\x01');
    list.push({
      sha,
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      subject: subject ?? '',
      paths: rest.map((l) => l.trim()).filter(Boolean),
    });
  }
  return list;
}

/** Every file path in the tree at `sha`. */
export function listFiles(dir: string, sha: string): string[] {
  return git(dir, ['ls-tree', '-r', '-z', '--name-only', sha])
    .split('\0')
    .filter(Boolean);
}

/** Contents of the given paths at `sha` (skips binaries and huge files). */
export function readFiles(
  dir: string,
  sha: string,
  paths: string[],
): Map<string, string> {
  const result = new Map<string, string>();
  if (!paths.length) return result;
  const run = spawnSync('git', ['-C', dir, 'cat-file', '--batch'], {
    input: paths.map((p) => `${sha}:${p}`).join('\n') + '\n',
    maxBuffer: 1024 * 1024 * 1024,
  });
  const buf = run.stdout;
  let pos = 0;
  for (const path of paths) {
    const nl = buf.indexOf(10, pos);
    if (nl < 0) break;
    const header = buf.subarray(pos, nl).toString('utf8');
    pos = nl + 1;
    const m = /^\S+ (\w+) (\d+)$/.exec(header);
    if (!m) continue; // "missing"
    const size = Number(m[2]);
    const body = buf.subarray(pos, pos + size);
    pos += size + 1;
    if (m[1] !== 'blob' || size > MAX_FILE_BYTES || body.includes(0)) continue;
    result.set(path, body.toString('utf8'));
  }
  return result;
}
