import { parseHunkRanges } from '../history/patch';

/** A file as GitHub's pulls/files and compare APIs return it. */
export interface GhFile {
  filename: string;
  previous_filename?: string;
  status: string;
  additions?: number;
  deletions?: number;
  patch?: string;
}

/** GitHub's per-file patches → one unified diff the engine can parse. */
export function toUnifiedDiff(files: GhFile[]): string {
  const out: string[] = [];
  for (const f of files) {
    if (!f.patch) continue; // binary or too large: GitHub sends no patch
    const oldPath =
      f.status === 'added' ? null : (f.previous_filename ?? f.filename);
    const newPath = f.status === 'removed' ? null : f.filename;
    out.push(
      `diff --git a/${oldPath ?? f.filename} b/${newPath ?? f.filename}`,
      `--- ${oldPath ? `a/${oldPath}` : '/dev/null'}`,
      `+++ ${newPath ? `b/${newPath}` : '/dev/null'}`,
      f.patch.replace(/\n$/, ''),
    );
  }
  return out.join('\n') + '\n';
}

/** New-side lines each file's patch adds (the lines a re-review looks at). */
export function addedLines(files: GhFile[]): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  for (const f of files) {
    if (!f.patch || f.status === 'removed') continue;
    const lines = new Set<number>();
    let n = 0;
    for (const line of f.patch.split('\n')) {
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (h) {
        n = Number(h[1]);
        continue;
      }
      if (line.startsWith('+')) lines.add(n++);
      else if (!line.startsWith('-') && !line.startsWith('\\')) n++;
    }
    // A pure deletion still "touches" the spot where code was removed.
    if (!lines.size)
      for (const m of f.patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)/gm))
        lines.add(Number(m[1]));
    map.set(f.filename, lines);
  }
  return map;
}

/** Lines GitHub accepts an inline comment on: inside the PR diff's new-side hunks. */
export function commentable(
  files: GhFile[],
): (path: string, line: number) => boolean {
  const ranges = new Map(
    files
      .filter((f) => f.patch && f.status !== 'removed')
      .map((f) => [f.filename, parseHunkRanges(f.patch, 'new')]),
  );
  return (path, line) =>
    (ranges.get(path) ?? []).some((r) => r.start <= line && line <= r.end);
}

export interface PostedFlag {
  key: string;
  path: string;
  line: number | null;
}

/**
 * Earlier findings this push fixed: no longer raised, and the new commits
 * changed their line (±3) or removed their file. Untouched ones stay open
 * (a re-review only looks at new lines, so "not raised" alone means nothing).
 */
export function fixedFlags(
  open: PostedFlag[],
  raisedKeys: Set<string>,
  touched: Map<string, Set<number>>,
  removedFiles: Set<string>,
): PostedFlag[] {
  return open.filter((f) => {
    if (raisedKeys.has(f.key)) return false;
    if (removedFiles.has(f.path)) return true;
    const lines = touched.get(f.path);
    if (!lines || f.line === null) return false;
    for (const l of lines) if (Math.abs(l - f.line) <= 3) return true;
    return false;
  });
}
