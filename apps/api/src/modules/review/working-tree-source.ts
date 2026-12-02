import { applyHunks, type DiffFile } from '../mcp/diff';
import type { ReviewSource } from './source';

/**
 * A change that exists only in someone's working tree (the MCP's
 * review_change): "old" is the scanned version, "new" is old + the diff.
 * Everything else (search, history, files not in the diff) comes from the
 * inner source at the scanned commit.
 */
export class WorkingTreeSource implements ReviewSource {
  private readonly byNew = new Map<string, DiffFile>();
  private readonly removed = new Set<string>();

  constructor(
    private readonly inner: ReviewSource,
    files: DiffFile[],
  ) {
    for (const f of files) {
      if (f.newPath) this.byNew.set(f.newPath, f);
      else if (f.oldPath) this.removed.add(f.oldPath);
    }
    if (inner.search) this.search = (w, l) => inner.search!(w, l);
    if (inner.listFiles) this.listFiles = () => inner.listFiles!();
    if (inner.history) this.history = (p, l) => inner.history!(p, l);
    if (inner.blame) this.blame = (p, l) => inner.blame!(p, l);
  }

  search?: ReviewSource['search'];
  listFiles?: ReviewSource['listFiles'];
  history?: ReviewSource['history'];
  blame?: ReviewSource['blame'];

  readOld(path: string): Promise<string | null> {
    return this.inner.readOld(path);
  }

  async readNew(path: string): Promise<string | null> {
    if (this.removed.has(path)) return null;
    const diff = this.byNew.get(path);
    if (!diff) return this.inner.readNew(path);
    if (diff.status === 'added')
      return diff.added.map((a) => a.text).join('\n');
    const old = await this.inner.readOld(diff.oldPath ?? path);
    if (old === null) return null;
    // Null when the diff wasn't made against the scanned version.
    return applyHunks(old.split('\n'), diff.patch)?.join('\n') ?? null;
  }
}
