import { PullRequestState, ScanStatus } from '@prisma/client';

import type { PrismaService } from '../../core/database/prisma.service';
import type { GithubApiService } from '../github/github-api.service';
import type { CommitNote, ReviewSource, SearchHit } from './source';

const enc = encodeURIComponent;
const encPath = (p: string) => p.split('/').map(enc).join('/');

export interface GithubSourceOptions {
  repositoryId: string;
  installationId: string;
  owner: string;
  name: string;
  /** The PR's base (merge-base) and head commits. */
  base: string;
  head: string;
  /** Files read per review, to bound API calls. */
  maxReads?: number;
}

/**
 * ReviewSource for the PR bot: file text at base/head from GitHub's
 * contents API (installation token); callers and definitions from the
 * latest successful scan's graph (CodeSymbol + SymbolEdge); history from
 * synced merged PRs (PullRequest + PullRequestFile). No blame: past-fix
 * findings need a git checkout, the "fixed recently" note still works.
 */
export class GithubReviewSource implements ReviewSource {
  private readonly cache = new Map<string, Promise<string | null>>();
  private reads = 0;
  private scanId?: Promise<string | null>;

  constructor(
    private readonly github: Pick<GithubApiService, 'getForInstallation'>,
    private readonly prisma: Pick<
      PrismaService,
      'scan' | 'codeSymbol' | 'symbolEdge' | 'sourceFile' | 'pullRequestFile'
    >,
    private readonly opts: GithubSourceOptions,
  ) {}

  private read(sha: string, path: string): Promise<string | null> {
    const key = `${sha}:${path}`;
    let hit = this.cache.get(key);
    if (!hit) {
      if (this.reads >= (this.opts.maxReads ?? 120))
        return Promise.resolve(null);
      this.reads++;
      hit = this.github
        .getForInstallation<{
          content?: string;
          encoding?: string;
          type?: string;
        }>(
          this.opts.installationId,
          `/repos/${enc(this.opts.owner)}/${enc(this.opts.name)}/contents/${encPath(path)}?ref=${enc(sha)}`,
        )
        .then((r) => {
          if (r.type && r.type !== 'file') return null;
          if (!r.content || r.encoding !== 'base64') return null;
          const text = Buffer.from(r.content, 'base64').toString('utf8');
          return text.includes('\0') ? null : text;
        })
        .catch(() => null);
      this.cache.set(key, hit);
    }
    return hit;
  }

  readOld(path: string) {
    return this.read(this.opts.base, path);
  }

  readNew(path: string) {
    return this.read(this.opts.head, path);
  }

  private latestScan(): Promise<string | null> {
    this.scanId ??= this.prisma.scan
      .findFirst({
        where: {
          repositoryId: this.opts.repositoryId,
          status: ScanStatus.SUCCEEDED,
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })
      .then((s) => s?.id ?? null)
      .catch(() => null);
    return this.scanId;
  }

  async listFiles(): Promise<string[]> {
    const scanId = await this.latestScan();
    if (!scanId) return [];
    const files = await this.prisma.sourceFile.findMany({
      where: { scanId },
      select: { path: true },
    });
    return files.map((f) => f.path);
  }

  /**
   * Graph-backed "search": the declarations named `word` (their header
   * line) and every place the graph says calls or references them. Lines'
   * text is read at head, so the engine's filters work as with git grep.
   */
  async search(word: string, limit: number): Promise<SearchHit[]> {
    const scanId = await this.latestScan();
    if (!scanId || !/^[\w$]+$/.test(word)) return [];
    const symbols = await this.prisma.codeSymbol.findMany({
      where: { scanId, name: word },
      select: { id: true, startLine: true, file: { select: { path: true } } },
      take: 10,
    });
    if (!symbols.length) return [];
    const edges = await this.prisma.symbolEdge.findMany({
      where: { scanId, toSymbolId: { in: symbols.map((s) => s.id) } },
      select: {
        line: true,
        fromSymbol: {
          select: { startLine: true, file: { select: { path: true } } },
        },
      },
      take: limit,
    });
    const spots = [
      ...symbols.map((s) => ({ path: s.file.path, line: s.startLine })),
      ...edges.map((e) => ({
        path: e.fromSymbol.file.path,
        line: e.line ?? e.fromSymbol.startLine,
      })),
    ];
    const hits: SearchHit[] = [];
    // A handful of files is enough for 5 callers; each costs one API call.
    const files = [...new Set(spots.map((s) => s.path))].slice(0, 8);
    for (const spot of spots) {
      if (hits.length >= limit) break;
      if (!files.includes(spot.path)) continue;
      const text = await this.readNew(spot.path);
      const line = text?.split('\n')[spot.line - 1];
      if (line !== undefined)
        hits.push({ path: spot.path, line: spot.line, text: line });
    }
    return hits;
  }

  /** Merged PRs that touched `path`, newest first (synced history). */
  async history(path: string, limit: number): Promise<CommitNote[]> {
    const rows = await this.prisma.pullRequestFile.findMany({
      where: {
        repositoryId: this.opts.repositoryId,
        path,
        pullRequest: { state: PullRequestState.MERGED },
      },
      select: {
        pullRequest: {
          select: {
            number: true,
            title: true,
            mergedAt: true,
            mergeCommitSha: true,
          },
        },
      },
      orderBy: { pullRequest: { mergedAt: 'desc' } },
      take: limit,
    });
    return rows.map(({ pullRequest: pr }) => ({
      sha: pr.mergeCommitSha ?? `pr-${pr.number}`,
      title: pr.title,
      pr: pr.number,
      at: pr.mergedAt ?? undefined,
    }));
  }
}
