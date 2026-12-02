import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface SearchHit {
  path: string;
  line: number;
  text: string;
}

export interface CommitNote {
  sha: string;
  title: string;
  pr?: number;
  at?: Date;
}

/**
 * Where the engine reads code and history from. The benchmarks use a local
 * git checkout; the PR bot uses the GitHub API and the scanned graph. Every
 * method but the two reads is optional: the engine degrades, never crashes.
 */
export interface ReviewSource {
  /** File at the PR's base (null: new file or unreadable). */
  readOld(path: string): Promise<string | null>;
  /** File at the PR's head (null: deleted or unreadable). */
  readNew(path: string): Promise<string | null>;
  /** Whole-word text search at head. */
  search?(word: string, limit: number): Promise<SearchHit[]>;
  /** Every path at head. */
  listFiles?(): Promise<string[]>;
  /** Commits before the PR that touched `path`, newest first. */
  history?(path: string, limit: number): Promise<CommitNote[]>;
  /** For old-side line numbers: the commit that last wrote each, at base. */
  blame?(path: string, lines: number[]): Promise<Map<number, CommitNote>>;
}

/** "Fix x (#123)", "Merge pull request #123 from …" → 123. */
export function prNumberOf(subject: string): number | undefined {
  const m =
    /\(#(\d+)\)\s*$/.exec(subject) ?? /pull request #(\d+)/i.exec(subject);
  return m ? Number(m[1]) : undefined;
}

/** A local git repository with both the PR's base and head commits. */
export class GitReviewSource implements ReviewSource {
  private files?: Promise<string[]>;
  private readonly cache = new Map<string, Promise<string | null>>();

  constructor(
    private readonly dir: string,
    private readonly base: string,
    private readonly head: string,
  ) {}

  private async git(
    args: string[],
    maxBuffer = 256 * 1024 * 1024,
  ): Promise<string> {
    const { stdout } = await run('git', ['-C', this.dir, ...args], {
      maxBuffer,
      encoding: 'utf8',
      windowsHide: true,
    });
    return stdout;
  }

  private read(sha: string, path: string): Promise<string | null> {
    const key = `${sha}:${path}`;
    let hit = this.cache.get(key);
    if (!hit) {
      hit = this.git(['show', key], 8 * 1024 * 1024)
        .then((t) => (t.includes('\0') ? null : t))
        .catch(() => null);
      this.cache.set(key, hit);
    }
    return hit;
  }

  readOld(path: string) {
    return this.read(this.base, path);
  }

  readNew(path: string) {
    return this.read(this.head, path);
  }

  listFiles(): Promise<string[]> {
    this.files ??= this.git(['ls-tree', '-r', '--name-only', this.head])
      .then((o) => o.split('\n').filter(Boolean))
      .catch(() => []);
    return this.files;
  }

  async search(word: string, limit: number): Promise<SearchHit[]> {
    if (!/^[\w$]+$/.test(word)) return [];
    try {
      const out = await this.git([
        'grep',
        '-n',
        '-w',
        '-I',
        '--max-count=3',
        '-e',
        word,
        this.head,
        '--',
        ':!*.min.js',
        ':!*.lock',
        ':!*lock.json',
        ':!*.snap',
        ':!*.svg',
      ]);
      const hits: SearchHit[] = [];
      for (const raw of out.split('\n')) {
        // <sha>:<path>:<line>:<text>
        const m = /^[0-9a-f]+:(.+?):(\d+):(.*)$/.exec(raw);
        if (!m) continue;
        hits.push({ path: m[1], line: Number(m[2]), text: m[3] });
        if (hits.length >= limit) break;
      }
      return hits;
    } catch {
      return []; // exit 1 = no match
    }
  }

  async history(path: string, limit: number): Promise<CommitNote[]> {
    try {
      const out = await this.git([
        'log',
        this.base,
        `-n${limit}`,
        '--no-merges',
        '--format=%H%x01%ct%x01%s',
        '--',
        path,
      ]);
      return out
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          const [sha, ct, title] = l.split('\x01');
          return {
            sha,
            title,
            pr: prNumberOf(title),
            at: new Date(Number(ct) * 1000),
          };
        });
    } catch {
      return [];
    }
  }

  async blame(path: string, lines: number[]): Promise<Map<number, CommitNote>> {
    const result = new Map<number, CommitNote>();
    if (!lines.length) return result;
    const sorted = [...new Set(lines)].sort((a, b) => a - b);
    const args = ['blame', '-w', '--line-porcelain'];
    for (const l of sorted) args.push('-L', `${l},${l}`);
    args.push(this.base, '--', path);
    let out: string;
    try {
      out = await this.git(args);
    } catch {
      return result;
    }
    const notes = new Map<string, CommitNote>();
    let sha = '';
    let line = 0;
    let time = 0;
    for (const raw of out.split('\n')) {
      const head = /^([0-9a-f]{40}) \d+ (\d+)/.exec(raw);
      if (head) {
        sha = head[1];
        line = Number(head[2]);
        continue;
      }
      if (raw.startsWith('committer-time ')) time = Number(raw.slice(15));
      else if (raw.startsWith('summary ')) {
        const title = raw.slice(8);
        const note = notes.get(sha) ?? {
          sha,
          title,
          pr: prNumberOf(title),
          at: new Date(time * 1000),
        };
        notes.set(sha, note);
        result.set(line, note);
      }
    }
    return result;
  }
}

/** Code from the diff only (no repository): no callers, no history. */
export class DiffOnlySource implements ReviewSource {
  readOld(): Promise<string | null> {
    return Promise.resolve(null);
  }
  readNew(): Promise<string | null> {
    return Promise.resolve(null);
  }
}
