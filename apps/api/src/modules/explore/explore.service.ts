import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FindingConfidence, PullRequestState, Scan } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { GithubApiError, GithubApiService } from '../github/github-api.service';
import { ScansService, toScanDto } from '../scans/scans.service';
import { cleanBody } from '../history/decisions';
import type {
  CallerFileDto,
  DecisionDto,
  ExploreFileDto,
  ExploreOverviewDto,
  FileStoryDto,
  FindingDto,
  FindingsQueryDto,
  SourceDto,
} from './explore.dto';
import { PARSED_LANGUAGES } from '../scans/pipeline/languages';

const RANK: Record<FindingConfidence, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
/** Source files kept in memory for code receipts (commit-pinned, so never stale). */
const SOURCE_CACHE_SIZE = 100;
const MAX_SOURCE_LINES = 5_000;

/**
 * Read side of Phase 2: everything the Explore page shows, from the newest
 * successful scan (graph + findings) and the repository's history (PRs,
 * decisions). Every method is scoped to the caller's workspace.
 */
@Injectable()
export class ExploreService {
  private readonly sourceCache = new Map<string, string[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly scans: ScansService,
    private readonly github: GithubApiService,
  ) {}

  /**
   * The file's text at the scanned commit, for code receipts. Read live from
   * GitHub with the installation token (Synapse never stores source code) and
   * cached in memory by commit + path.
   */
  async source(
    workspaceId: string,
    repositoryId: string,
    path: string,
  ): Promise<SourceDto> {
    const repo = await this.prisma.repository.findFirst({
      where: { id: repositoryId, workspaceId },
      include: { installation: true },
    });
    if (!repo) throw new NotFoundException('Repository not found.');
    const scan = await this.scans.latestSucceeded(repositoryId);
    if (!scan?.commitSha || !repo.installation) {
      throw new NotFoundException('No scanned commit to read code from.');
    }
    const known = await this.prisma.sourceFile.findUnique({
      where: { scanId_path: { scanId: scan.id, path } },
      select: { id: true },
    });
    if (!known)
      throw new NotFoundException('File not found in the latest scan.');

    const lines = await this.textAt(
      repo.installation.installationId,
      repo.owner,
      repo.name,
      scan.commitSha,
      path,
    );
    return { path, commitSha: scan.commitSha, lines };
  }

  /**
   * A file's lines at any commit, read live from GitHub with the installation
   * token and cached in memory by commit + path (a commit never changes).
   * Throws BadGateway when GitHub can't serve it.
   */
  async textAt(
    installationId: string,
    owner: string,
    name: string,
    ref: string,
    path: string,
  ): Promise<string[]> {
    const key = `${owner}/${name}@${ref}:${path}`;
    const cached = this.sourceCache.get(key);
    if (cached) return cached;
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    let lines: string[];
    try {
      const file = await this.github.getForInstallation<{
        content?: string;
        encoding?: string;
      }>(
        installationId,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encodedPath}?ref=${ref}`,
      );
      const text =
        file.encoding === 'base64' && file.content
          ? Buffer.from(file.content, 'base64').toString('utf8')
          : '';
      lines = text.split('\n').slice(0, MAX_SOURCE_LINES);
    } catch (error) {
      if (error instanceof GithubApiError) {
        throw new BadGatewayException(
          `GitHub request failed (${error.status}).`,
        );
      }
      throw error;
    }
    this.sourceCache.set(key, lines);
    if (this.sourceCache.size > SOURCE_CACHE_SIZE) {
      const oldest = this.sourceCache.keys().next().value;
      if (oldest) this.sourceCache.delete(oldest);
    }
    return lines;
  }

  async overview(
    workspaceId: string,
    repositoryId: string,
  ): Promise<ExploreOverviewDto> {
    const repo = await this.repository(workspaceId, repositoryId);
    const [scan, latest, pullRequests, decisions] = await Promise.all([
      this.scans.latestSucceeded(repositoryId),
      this.prisma.scan.findFirst({
        where: { repositoryId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.pullRequest.count({ where: { repositoryId } }),
      this.prisma.decision.count({
        where: { repositoryId, status: { not: 'REJECTED' } },
      }),
    ]);
    const findings = scan
      ? await this.prisma.finding.groupBy({
          by: ['type'],
          where: { scanId: scan.id },
          _count: { _all: true },
        })
      : [];
    const byLanguage = scan
      ? await this.prisma.sourceFile.groupBy({
          by: ['language'],
          where: { scanId: scan.id },
          _sum: { loc: true },
        })
      : [];
    const totalLoc = byLanguage.reduce((n, l) => n + (l._sum.loc ?? 0), 0);
    const languages = byLanguage
      .map((l) => ({
        language: l.language,
        share: totalLoc ? (l._sum.loc ?? 0) / totalLoc : 0,
        understood: PARSED_LANGUAGES.has(l.language),
      }))
      .sort((x, y) => y.share - x.share)
      .slice(0, 6);
    const understoodShare = totalLoc
      ? byLanguage
          .filter((l) => PARSED_LANGUAGES.has(l.language))
          .reduce((n, l) => n + (l._sum.loc ?? 0), 0) / totalLoc
      : 1;
    return {
      scan: scan ? toScanDto(scan) : null,
      latest: latest ? toScanDto(latest) : null,
      findings: Object.fromEntries(
        findings.map((f) => [f.type, f._count._all]),
      ),
      pullRequests,
      decisions,
      historySyncedAt: repo.historySyncedAt,
      historySyncError: repo.historySyncError,
      languages,
      understoodShare,
    };
  }

  async files(
    workspaceId: string,
    repositoryId: string,
  ): Promise<ExploreFileDto[]> {
    const scan = await this.scanFor(workspaceId, repositoryId);
    if (!scan) return [];
    const [files, symbols, findings] = await Promise.all([
      this.prisma.sourceFile.findMany({
        where: { scanId: scan.id },
        select: { id: true, path: true, language: true, loc: true },
        orderBy: { path: 'asc' },
      }),
      this.prisma.codeSymbol.groupBy({
        by: ['fileId'],
        where: { scanId: scan.id },
        _count: { _all: true },
      }),
      this.prisma.finding.groupBy({
        by: ['fileId'],
        where: { scanId: scan.id },
        _count: { _all: true },
      }),
    ]);
    const symbolCount = new Map(symbols.map((s) => [s.fileId, s._count._all]));
    const findingCount = new Map(
      findings.map((f) => [f.fileId, f._count._all]),
    );
    return files.map((f) => ({
      path: f.path,
      language: f.language,
      loc: f.loc,
      symbols: symbolCount.get(f.id) ?? 0,
      findings: findingCount.get(f.id) ?? 0,
    }));
  }

  async file(
    workspaceId: string,
    repositoryId: string,
    path: string,
  ): Promise<FileStoryDto> {
    const scan = await this.scanFor(workspaceId, repositoryId);
    if (!scan)
      throw new NotFoundException(
        'This repository has no successful scan yet.',
      );
    const file = await this.prisma.sourceFile.findUnique({
      where: { scanId_path: { scanId: scan.id, path } },
    });
    if (!file)
      throw new NotFoundException('File not found in the latest scan.');

    const symbols = await this.prisma.codeSymbol.findMany({
      where: { fileId: file.id },
      orderBy: { startLine: 'asc' },
    });
    const ids = symbols.map((s) => s.id);
    const [
      incoming,
      outgoing,
      imports,
      importedBy,
      findings,
      symbolCount,
      findingCount,
    ] = await Promise.all([
      this.prisma.symbolEdge.findMany({
        where: { toSymbolId: { in: ids } },
        include: {
          fromSymbol: { include: { file: { select: { path: true } } } },
        },
      }),
      this.prisma.symbolEdge.groupBy({
        by: ['fromSymbolId'],
        where: { fromSymbolId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.fileImport.findMany({
        where: { fromFileId: file.id },
        include: { toFile: { select: { path: true } } },
      }),
      this.prisma.fileImport.findMany({
        where: { toFileId: file.id },
        include: { fromFile: { select: { path: true } } },
      }),
      this.findingsWhere({ scanId: scan.id, fileId: file.id }),
      this.prisma.codeSymbol.count({ where: { fileId: file.id } }),
      this.prisma.finding.count({ where: { fileId: file.id } }),
    ]);

    const byId = new Map(symbols.map((s) => [s.id, s]));
    const usedBy = new Map<string, Set<string>>();
    for (const edge of incoming) {
      const set = usedBy.get(edge.toSymbolId) ?? new Set<string>();
      set.add(edge.fromSymbolId);
      usedBy.set(edge.toSymbolId, set);
    }
    const uses = new Map(outgoing.map((o) => [o.fromSymbolId, o._count._all]));
    const foreign = incoming.filter((e) => e.fromSymbol.fileId !== file.id);
    const groups = new Map<string, CallerFileDto>();
    for (const e of foreign) {
      const callerPath = e.fromSymbol.file.path;
      const group = groups.get(callerPath) ?? { path: callerPath, calls: [] };
      group.calls.push({
        symbol: e.fromSymbol.qualifiedName,
        target: byId.get(e.toSymbolId)?.qualifiedName ?? '',
        line: e.line ?? e.fromSymbol.startLine,
        kind: e.kind,
      });
      groups.set(callerPath, group);
    }
    const callers = [...groups.values()]
      .map((g) => ({ ...g, calls: g.calls.sort((a, b) => a.line - b.line) }))
      .sort(
        (a, b) =>
          b.calls.length - a.calls.length || a.path.localeCompare(b.path),
      )
      .slice(0, 30);

    const history = await this.history(repositoryId, path);

    return {
      file: {
        path: file.path,
        language: file.language,
        loc: file.loc,
        symbols: symbolCount,
        findings: findingCount,
      },
      symbols: symbols.map((s) => ({
        id: s.id,
        name: s.name,
        qualifiedName: s.qualifiedName,
        kind: s.kind,
        startLine: s.startLine,
        endLine: s.endLine,
        exported: s.exported,
        usedBy: usedBy.get(s.id)?.size ?? 0,
        uses: uses.get(s.id) ?? 0,
      })),
      usedBy: callers,
      usedByPlaces: foreign.length,
      imports: imports.map((i) => i.toFile.path).sort(),
      importedBy: importedBy.map((i) => i.fromFile.path).sort(),
      findings,
      ...history,
    };
  }

  async findings(
    workspaceId: string,
    repositoryId: string,
    query: FindingsQueryDto,
  ): Promise<FindingDto[]> {
    const scan = await this.scanFor(workspaceId, repositoryId);
    if (!scan) return [];
    return this.findingsWhere({
      scanId: scan.id,
      ...(query.type ? { type: query.type } : {}),
      ...(query.confidence ? { confidence: query.confidence } : {}),
    });
  }

  // ─── internals ──────────────────────────────────────────────────────────

  private async findingsWhere(where: {
    scanId: string;
    fileId?: string;
    type?: FindingDto['type'];
    confidence?: FindingDto['confidence'];
  }): Promise<FindingDto[]> {
    const rows = await this.prisma.finding.findMany({
      where,
      include: {
        file: { select: { path: true } },
        symbol: { select: { qualifiedName: true, startLine: true } },
        relatedSymbol: {
          select: { startLine: true, file: { select: { path: true } } },
        },
      },
      // Postgres sorts the enum in declared order (HIGH, MEDIUM, LOW): a repo
      // with more than 500 findings must never drop its sure ones.
      orderBy: [{ confidence: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return rows
      .map((f) => ({
        id: f.id,
        type: f.type,
        confidence: f.confidence,
        message: f.message,
        reason: detailString(f.details, 'reason'),
        path: f.file?.path ?? null,
        // API-call findings point at the call itself, not the function start.
        line: detailLine(f.details) ?? f.symbol?.startLine ?? null,
        symbol: f.symbol?.qualifiedName ?? null,
        similarity: f.similarity,
        relatedPath: f.relatedSymbol?.file.path ?? null,
        relatedLine: f.relatedSymbol?.startLine ?? null,
      }))
      .sort(
        (a, b) =>
          RANK[a.confidence] - RANK[b.confidence] ||
          (a.path ?? '').localeCompare(b.path ?? '') ||
          (a.line ?? 0) - (b.line ?? 0),
      );
  }

  /** Decisions, owners and recent PRs for one path (survive rescans). */
  private async history(repositoryId: string, path: string) {
    const [links, touched] = await Promise.all([
      this.prisma.decisionLink.findMany({
        where: {
          path,
          decision: { repositoryId, status: { not: 'REJECTED' } },
        },
        include: {
          decision: {
            include: {
              pullRequest: { select: { number: true, mergedAt: true } },
            },
          },
        },
        take: 50,
      }),
      this.prisma.pullRequestFile.findMany({
        where: { repositoryId, path },
        include: { pullRequest: true },
        take: 200,
      }),
    ]);

    const sorted = [...links].sort(
      (a, b) =>
        // Confirmed first, then newest.
        Number(b.decision.status === 'CONFIRMED') -
          Number(a.decision.status === 'CONFIRMED') ||
        b.decision.createdAt.getTime() - a.decision.createdAt.getTime(),
    );
    const decisions: DecisionDto[] = sorted.map((l) => ({
      id: l.decision.id,
      summary: l.decision.summary,
      rationale: l.decision.rationale,
      source: l.decision.source,
      status: l.decision.status,
      startLine: l.startLine,
      endLine: l.endLine,
      pullRequest: l.decision.pullRequest?.number ?? null,
      url: l.decision.sourceUrl,
      decidedAt: l.decision.pullRequest?.mergedAt ?? l.decision.createdAt,
      symbolName: l.symbolName,
    }));

    const prs = touched
      .map((t) => t.pullRequest)
      .sort(
        (a, b) =>
          (b.mergedAt ?? b.githubCreatedAt).getTime() -
          (a.mergedAt ?? a.githubCreatedAt).getTime(),
      );
    const counts = new Map<string, number>();
    for (const pr of prs) {
      if (
        pr.state === PullRequestState.MERGED &&
        pr.authorLogin &&
        !pr.authorLogin.endsWith('[bot]')
      ) {
        counts.set(pr.authorLogin, (counts.get(pr.authorLogin) ?? 0) + 1);
      }
    }
    return {
      decisions,
      owners: [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([login, pullRequests]) => ({ login, pullRequests })),
      pullRequests: prs.slice(0, 15).map((pr) => ({
        number: pr.number,
        title: pr.title,
        state: pr.state,
        author: pr.authorLogin,
        mergedAt: pr.mergedAt,
        url: pr.htmlUrl,
        excerpt: excerptOf(pr.body),
      })),
    };
  }

  private async repository(workspaceId: string, repositoryId: string) {
    const repo = await this.prisma.repository.findFirst({
      where: { id: repositoryId, workspaceId },
    });
    if (!repo) throw new NotFoundException('Repository not found.');
    return repo;
  }

  private async scanFor(
    workspaceId: string,
    repositoryId: string,
  ): Promise<Scan | null> {
    await this.repository(workspaceId, repositoryId);
    return this.scans.latestSucceeded(repositoryId);
  }
}

function detailLine(details: unknown): number | null {
  if (details && typeof details === 'object' && 'line' in details) {
    const line = details.line;
    return typeof line === 'number' ? line : null;
  }
  return null;
}

function detailString(details: unknown, key: string): string | null {
  if (details && typeof details === 'object' && key in details) {
    const value = (details as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : null;
  }
  return null;
}

/** A PR's "Why" section, else its first real paragraph (template noise removed). */
export function excerptOf(body: string | null): string | null {
  const text = cleanBody(body);
  if (!text) return null;
  const why =
    /^#{1,6}\s*(why|motivation|context|reason|background|problem)\b.*$/im.exec(
      text,
    );
  let chosen = '';
  if (why) {
    const rest = text.slice(why.index + why[0].length);
    const next = rest.search(/^#{1,6}\s/m);
    chosen = (next === -1 ? rest : rest.slice(0, next)).trim();
  }
  if (!chosen) {
    chosen =
      text
        .split(/\n\s*\n/)
        .map((p) => p.replace(/^#{1,6}\s.*$/gm, '').trim())
        .find((p) => p.length >= 20) ?? '';
  }
  if (!chosen) return null;
  const flat = chosen.replace(/\s+/g, ' ');
  return flat.length > 320 ? `${flat.slice(0, 319)}…` : flat;
}
