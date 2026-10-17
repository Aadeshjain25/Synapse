/**
 * Unified diffs (the output of `git diff`) for check_change: which files a
 * change touches, which lines it adds and removes, and the new version of a
 * file rebuilt from the scanned version plus the diff.
 */

export interface DiffLine {
  line: number;
  text: string;
}

export interface DiffFile {
  /** null for a new file */
  oldPath: string | null;
  /** null for a deleted file */
  newPath: string | null;
  status: 'added' | 'removed' | 'modified' | 'renamed';
  /** The hunks ("@@ … @@" and their lines), for parseHunkRanges/applyHunks. */
  patch: string;
  added: DiffLine[];
  removed: DiffLine[];
}

const stripPrefix = (path: string): string | null => {
  const clean = path.trim().replace(/\t.*$/, '').replace(/^"|"$/g, '');
  if (clean === '/dev/null') return null;
  return clean.replace(/^[ab]\//, '');
};

/** Parse `git diff` output (with or without `diff --git` headers). */
export function parseUnifiedDiff(text: string): DiffFile[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  let hunk: string[] = [];
  let oldLine = 0;
  let newLine = 0;
  let renameFrom: string | null = null;
  let renameTo: string | null = null;

  const flush = () => {
    if (current) {
      current.patch = hunk.join('\n');
      files.push(current);
    }
    current = null;
    hunk = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      flush();
      renameFrom = renameTo = null;
      continue;
    }
    if (line.startsWith('rename from ')) renameFrom = line.slice(12).trim();
    if (line.startsWith('rename to ')) renameTo = line.slice(10).trim();
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      flush();
      const oldPath = stripPrefix(line.slice(4));
      const newPath = stripPrefix(lines[i + 1].slice(4));
      current = {
        oldPath,
        newPath,
        status: !oldPath
          ? 'added'
          : !newPath
            ? 'removed'
            : oldPath !== newPath
              ? 'renamed'
              : 'modified',
        patch: '',
        added: [],
        removed: [],
      };
      i++;
      continue;
    }
    if (!current) {
      // A pure rename has no ---/+++ lines.
      if (renameFrom && renameTo && !line.trim()) {
        files.push({
          oldPath: renameFrom,
          newPath: renameTo,
          status: 'renamed',
          patch: '',
          added: [],
          removed: [],
        });
        renameFrom = renameTo = null;
      }
      continue;
    }
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      hunk.push(line);
      continue;
    }
    if (!hunk.length) continue;
    const file = current;
    if (line.startsWith('+')) {
      file.added.push({ line: newLine++, text: line.slice(1) });
      hunk.push(line);
    } else if (line.startsWith('-')) {
      file.removed.push({ line: oldLine++, text: line.slice(1) });
      hunk.push(line);
    } else if (line.startsWith(' ') || line === '') {
      // An empty line inside a hunk is a blank context line.
      if (line === '' && i === lines.length - 1) continue;
      oldLine++;
      newLine++;
      hunk.push(line || ' ');
    } else if (line.startsWith('\\')) {
      continue; // "\ No newline at end of file"
    }
  }
  flush();
  return files;
}

/**
 * The new file: `base` (the scanned version) with the diff's hunks applied.
 * Returns null when the context doesn't match, i.e. the diff was made
 * against a different version than the one Synapse scanned.
 */
export function applyHunks(base: string[], patch: string): string[] | null {
  const out: string[] = [];
  let at = 0; // index into base
  const lines = patch.split('\n');
  const same = (a: string | undefined, b: string) =>
    a !== undefined && a.replace(/\s+$/, '') === b.replace(/\s+$/, '');
  for (let i = 0; i < lines.length; i++) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(lines[i]);
    if (!header) continue;
    const oldStart = Number(header[1]);
    const oldCount = header[2] === undefined ? 1 : Number(header[2]);
    // "-12,0" inserts after line 12; otherwise the hunk starts at line 12.
    const startIndex = oldCount === 0 ? oldStart : oldStart - 1;
    if (startIndex < at || startIndex > base.length) return null;
    while (at < startIndex) out.push(base[at++]);
    for (i++; i < lines.length && !lines[i].startsWith('@@'); i++) {
      const line = lines[i];
      const body = line.slice(1);
      if (line.startsWith('+')) out.push(body);
      else if (line.startsWith('-')) {
        if (!same(base[at], body)) return null;
        at++;
      } else {
        if (!same(base[at], body)) return null;
        out.push(base[at++]);
      }
    }
    i--;
  }
  while (at < base.length) out.push(base[at++]);
  return out;
}
