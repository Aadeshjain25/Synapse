import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  FindingType,
  InstallationStatus,
  Prisma,
  PullRequestState,
} from '@prisma/client';

import type { AppConfig } from '../../config/app.config';
import { PrismaService } from '../../core/database/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../../core/jobs/jobs.types';
import { GithubApiError, GithubApiService } from '../github/github-api.service';
import { parseHunkRanges, type LineRange } from '../history/patch';
import {
  isConfigPath,
  isConventionalEntry,
  isTestPath,
} from '../scans/pipeline/cleanup/paths';
import { parseFile } from '../scans/pipeline/graph/parse-file';
import { ScansService } from '../scans/scans.service';
import {
  COMMENT_MARKER,
  assessRisk,
  overlaps,
  renderComment,
  sensitiveAreas,
  suggestSplit,
  type ChangedFile,
  type Flag,
  type Hotspot,
  type ImpactGroup,
  type Owner,
  type ReviewModel,
  type WhyItem,
} from './pr-analysis';

interface GhPullDetail {
  number: number;
  state: 'open' | 'closed';
  draft?: boolean;
  user: { login: string } | null;
  head: { sha: string };
}

interface GhPullFileDetail {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

interface GhComment {
  id: number;
  body?: string | null;
}

export const PR_REVIEW_LIMITS = {
  filePages: 3,
  /** Changed files read at the head commit for duplicate / N+1 checks. */
  headFiles: 20,
  /** Skip files bigger than this (generated code, bundles). */
  maxFileBytes: 300_000,
  /** Functions smaller than this are too generic to call duplicates. */
  minDuplicateTokens: 30,
};

const CODE_FILE = /\.(c|m)?(t|j)sx?$/;
const FIX_TITLE = /^(fix|hotfix|bugfix)\b|\bfix(e[sd])?\b|\bbug\b/i;
const REVERT_TITLE = /^revert\b/i;

export type ReviewOutcome =
  | 'posted'
  | 'updated'
  | 'unchanged'
  | 'skipped'
  | 'no-permission';

/**
 * The PR bot. On every push to an open pull request it builds the context a
 * reviewer needs (the why behind the touched code, what depends on it, risk,
 * duplicates and N+1 calls the change introduces, who knows the area) from
 * the code graph and history, and keeps one comment on the PR up to date.
 * Facts come from the deterministic graph; nothing here guesses.
 */
@Injectable()
export class PrReviewService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PrReviewService.name);
  private readonly webUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
    private readonly scans: ScansService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    config: ConfigService,
  ) {
    this.webUrl = config.getOrThrow<AppConfig>('app').webUrl;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.jobs.enabled) return;
    await this.jobs.process(
      'pr-review',
      ({ repositoryId, number }) =>
        this.review(repositoryId, number).then(() => undefined),
      { retryLimit: 2, expireInSeconds: 5 * 60 },
    );
  }

  enqueue(repositoryId: string, number: number): Promise<string | null> {
    return this.jobs.enqueue(
      'pr-review',
      { repositoryId, number },
      { singletonKey: `${repositoryId}:${number}` },
    );
  }

  async review(repositoryId: string, number: number): Promise<ReviewOutcome> {
    const repo = await this.prisma.repository.findUnique({
      where: { id: repositoryId },
      include: { installation: true },
    });
    if (
      !repo?.prBotEnabled ||
      !repo.installation ||
      repo.installation.status !== InstallationStatus.ACTIVE
    ) {
      return 'skipped';
    }
    const installationId = repo.installation.installationId;
    const base = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;

    const pull = await this.github.getForInstallation<GhPullDetail>(
      installationId,
      `${base}/pulls/${number}`,
    );
    if (pull.state !== 'open' || pull.draft) return 'skipped';

    const existing = await this.prisma.prReview.findUnique({
      where: { repositoryId_number: { repositoryId, number } },
    });
    if (existing?.commentId && existing.headSha === pull.head.sha) {
      return 'unchanged';
    }

    const ghFiles: GhPullFileDetail[] = [];
    for (let page = 1; page <= PR_REVIEW_LIMITS.filePages; page++) {
      const batch = await this.github.getForInstallation<GhPullFileDetail[]>(
        installationId,
        `${base}/pulls/${number}/files?per_page=100&page=${page}`,
      );
      ghFiles.push(...batch);
      if (batch.length < 100) break;
    }

    const model = await this.buildModel(
      repo,
      installationId,
      base,
      pull,
      ghFiles,
    );
    const body = renderComment(model);

    let commentId = existing?.commentId ?? null;
    let outcome: ReviewOutcome;
    try {
      if (!commentId)
        commentId = await this.findOwnComment(installationId, base, number);
      if (commentId) {
        try {
          await this.github.writeForInstallation(
            installationId,
            `${base}/issues/comments/${commentId}`,
            'PATCH',
            { body },
          );
          outcome = 'updated';
        } catch (error) {
          // Someone deleted our comment: post a fresh one.
          if (!(error instanceof GithubApiError) || error.status !== 404)
            throw error;
          commentId = await this.postComment(
            installationId,
            base,
            number,
            body,
          );
          outcome = 'posted';
        }
      } else {
        commentId = await this.postComment(installationId, base, number, body);
        outcome = 'posted';
      }
    } catch (error) {
      if (
        error instanceof GithubApiError &&
        (error.status === 403 || error.status === 404)
      ) {
        // The app lacks "Pull requests: write" here; nothing to retry.
        this.logger.warn(
          `PR bot can't comment on ${repo.fullName}#${number} (${error.status}). Check the GitHub App's pull request permission.`,
        );
        commentId = null;
        outcome = 'no-permission';
      } else {
        throw error;
      }
    }

    const summary = {
      files: model.files.length,
      additions: model.additions,
      deletions: model.deletions,
      dependentFiles: model.dependentFiles,
      reasons: model.risk.reasons,
      flags: model.flags.map((f) => ({
        kind: f.kind,
        path: f.path,
        line: f.line ?? null,
      })),
      why: model.why.length,
    } satisfies Prisma.InputJsonObject;
    await this.prisma.prReview.upsert({
      where: { repositoryId_number: { repositoryId, number } },
      create: {
        repositoryId,
        number,
        headSha: pull.head.sha,
        commentId,
        risk: model.risk.level,
        summary,
      },
      update: {
        headSha: pull.head.sha,
        commentId,
        risk: model.risk.level,
        summary,
      },
    });
    this.logger.log(
      `PR bot ${repo.fullName}#${number}: ${outcome}, risk ${model.risk.level}`,
    );
    return outcome;
  }

  // ─── facts ──────────────────────────────────────────────────────────────

  private async buildModel(
    repo: { id: string; workspaceId: string },
    installationId: string,
    base: string,
    pull: GhPullDetail,
    ghFiles: GhPullFileDetail[],
  ): Promise<ReviewModel> {
    const files: ChangedFile[] = ghFiles.map((f) => ({
      path: f.filename,
      previousPath: f.previous_filename ?? null,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      oldRanges: parseHunkRanges(f.patch, 'old'),
    }));
    const additions = files.reduce((n, f) => n + f.additions, 0);
    const deletions = files.reduce((n, f) => n + f.deletions, 0);
    const exploreUrl = `${this.webUrl}/workspaces/${repo.workspaceId}/repositories/${repo.id}`;

    const scan = await this.scans.latestSucceeded(repo.id);
    if (!scan) {
      return {
        number: pull.number,
        files,
        additions,
        deletions,
        impact: [],
        dependentFiles: 0,
        why: [],
        flags: [],
        hotspots: [],
        owners: [],
        tests: [],
        risk: { level: 'LOW', reasons: [] },
        split: null,
        exploreUrl,
        scanned: false,
      };
    }

    const prPaths = new Set(
      files.flatMap((f) => [f.path, f.previousPath ?? f.path]),
    );
    const basePaths = files
      .filter((f) => f.status !== 'added')
      .map((f) => f.previousPath ?? f.path);
    const fileByBasePath = new Map(
      files.map((f) => [f.previousPath ?? f.path, f]),
    );

    const sourceFiles = await this.prisma.sourceFile.findMany({
      where: { scanId: scan.id, path: { in: basePaths } },
      select: { id: true, path: true },
    });
    const pathOfFile = new Map(sourceFiles.map((f) => [f.id, f.path]));
    const symbols = await this.prisma.codeSymbol.findMany({
      where: { fileId: { in: sourceFiles.map((f) => f.id) } },
      select: {
        id: true,
        qualifiedName: true,
        startLine: true,
        endLine: true,
        fileId: true,
      },
    });

    // Symbols this PR changes (or deletes) on the base side.
    const changed = symbols.filter((sym) => {
      const file = fileByBasePath.get(pathOfFile.get(sym.fileId) ?? '');
      if (!file) return false;
      if (file.status === 'removed') return true;
      return overlaps(file.oldRanges, sym.startLine, sym.endLine);
    });
    const removedIds = new Set(
      changed
        .filter(
          (sym) =>
            fileByBasePath.get(pathOfFile.get(sym.fileId) ?? '')?.status ===
            'removed',
        )
        .map((sym) => sym.id),
    );

    const [incoming, decisionLinks, touched, findings, importers] =
      await Promise.all([
        this.prisma.symbolEdge.findMany({
          where: { toSymbolId: { in: changed.map((c) => c.id) } },
          select: {
            toSymbolId: true,
            line: true,
            fromSymbol: {
              select: {
                qualifiedName: true,
                startLine: true,
                file: { select: { path: true } },
              },
            },
          },
          take: 2000,
        }),
        this.prisma.decisionLink.findMany({
          where: {
            path: { in: basePaths },
            decision: { repositoryId: repo.id, status: { not: 'REJECTED' } },
          },
          include: {
            decision: {
              include: { pullRequest: { select: { number: true } } },
            },
          },
          take: 100,
        }),
        this.prisma.pullRequestFile.findMany({
          where: { repositoryId: repo.id, path: { in: [...prPaths] } },
          select: {
            path: true,
            pullRequest: {
              select: {
                number: true,
                title: true,
                state: true,
                authorLogin: true,
                revertsNumber: true,
              },
            },
          },
          take: 2000,
        }),
        this.prisma.finding.findMany({
          where: {
            scanId: scan.id,
            type: FindingType.DEAD_CODE,
            fileId: { in: sourceFiles.map((f) => f.id) },
          },
          select: { fileId: true },
        }),
        this.prisma.fileImport.findMany({
          where: { toFileId: { in: sourceFiles.map((f) => f.id) } },
          select: { toFileId: true, fromFile: { select: { path: true } } },
        }),
      ]);

    // Blast radius: callers outside this PR.
    const symbolById = new Map(changed.map((c) => [c.id, c]));
    const groups = new Map<string, ImpactGroup>();
    const dependents = new Set<string>();
    let removedStillUsed = 0;
    for (const edge of incoming) {
      const callerPath = edge.fromSymbol.file.path;
      if (prPaths.has(callerPath)) continue;
      const target = symbolById.get(edge.toSymbolId);
      if (!target) continue;
      dependents.add(callerPath);
      const removed = removedIds.has(target.id);
      if (removed) removedStillUsed++;
      const group = groups.get(target.id) ?? {
        target: target.qualifiedName,
        targetPath: pathOfFile.get(target.fileId) ?? '',
        removed,
        callers: [],
      };
      group.callers.push({
        path: callerPath,
        line: edge.line ?? edge.fromSymbol.startLine,
        caller: edge.fromSymbol.qualifiedName,
      });
      groups.set(target.id, group);
    }
    // Files that import a changed file depend on it too (top-level usage
    // never shows up as a symbol edge).
    const changedFileIds = new Set(changed.map((c) => c.fileId));
    for (const imp of importers) {
      if (changedFileIds.has(imp.toFileId) && !prPaths.has(imp.fromFile.path))
        dependents.add(imp.fromFile.path);
    }
    const impact = [...groups.values()].sort(
      (a, b) =>
        Number(b.removed) - Number(a.removed) ||
        b.callers.length - a.callers.length,
    );

    // The why: decisions on the touched lines first, confirmed first.
    const why: WhyItem[] = decisionLinks
      .map((l) => {
        const file = fileByBasePath.get(l.path);
        const hit =
          !!file &&
          l.startLine !== null &&
          overlaps(file.oldRanges, l.startLine, l.endLine ?? l.startLine);
        return { l, hit };
      })
      .sort(
        (a, b) =>
          Number(b.hit) - Number(a.hit) ||
          Number(b.l.decision.status === 'CONFIRMED') -
            Number(a.l.decision.status === 'CONFIRMED') ||
          b.l.decision.createdAt.getTime() - a.l.decision.createdAt.getTime(),
      )
      .filter(
        (item, i, all) =>
          all.findIndex((o) => o.l.decisionId === item.l.decisionId) === i,
      )
      .slice(0, 5)
      .map(({ l }) => ({
        path: l.path,
        startLine: l.startLine,
        endLine: l.endLine,
        summary: l.decision.summary,
        pullRequest: l.decision.pullRequest?.number ?? null,
        url: l.decision.sourceUrl,
        confirmed: l.decision.status === 'CONFIRMED',
      }));

    // History: fixes and reverts that touched these files; who knows them.
    const hotspotMap = new Map<string, Hotspot>();
    const ownerCounts = new Map<string, number>();
    const author = pull.user?.login ?? null;
    for (const t of touched) {
      const pr = t.pullRequest;
      if (pr.number === pull.number) continue;
      const h = hotspotMap.get(t.path) ?? {
        path: t.path,
        fixes: 0,
        reverts: 0,
      };
      if (pr.revertsNumber !== null || REVERT_TITLE.test(pr.title)) h.reverts++;
      else if (pr.state === PullRequestState.MERGED && FIX_TITLE.test(pr.title))
        h.fixes++;
      hotspotMap.set(t.path, h);
      if (
        pr.state === PullRequestState.MERGED &&
        pr.authorLogin &&
        pr.authorLogin !== author &&
        !pr.authorLogin.endsWith('[bot]')
      ) {
        ownerCounts.set(
          pr.authorLogin,
          (ownerCounts.get(pr.authorLogin) ?? 0) + 1,
        );
      }
    }
    const hotspots = [...hotspotMap.values()]
      .filter((h) => h.reverts > 0 || h.fixes >= 2)
      .sort((a, b) => b.reverts - a.reverts || b.fixes - a.fixes)
      .slice(0, 3);
    const owners: Owner[] = [...ownerCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([login, pullRequests]) => ({ login, pullRequests }));

    // Tests that import the touched files, plus tests already in the PR.
    const tests = [
      ...new Set([
        ...importers.map((t) => t.fromFile.path).filter(isTestPath),
        ...files.map((f) => f.path).filter(isTestPath),
      ]),
    ].sort();

    const flags: Flag[] = await this.headFlags(
      scan.id,
      installationId,
      base,
      pull.head.sha,
      ghFiles,
    );
    const deadByFile = new Map<string, number>();
    for (const f of findings) {
      const path = f.fileId ? pathOfFile.get(f.fileId) : undefined;
      if (path) deadByFile.set(path, (deadByFile.get(path) ?? 0) + 1);
    }
    for (const [path, count] of [...deadByFile.entries()].slice(0, 3)) {
      flags.push({
        kind: 'existing_dead_code',
        path,
        message: `\`${path.slice(path.lastIndexOf('/') + 1)}\` already has ${count} unused export${count === 1 ? '' : 's'}: a good moment to clean ${count === 1 ? 'it' : 'them'} up`,
      });
    }

    const risk = assessRisk({
      files: files.length,
      lines: additions + deletions,
      dependentFiles: dependents.size,
      removedStillUsed,
      sensitive: sensitiveAreas(files.map((f) => f.path)),
      hotspots,
      flags,
    });

    return {
      number: pull.number,
      files,
      additions,
      deletions,
      impact,
      dependentFiles: dependents.size,
      why,
      flags,
      hotspots,
      owners,
      tests,
      risk,
      split: suggestSplit(files),
      exploreUrl,
      scanned: true,
    };
  }

  /**
   * Reads the changed code at the PR's head commit (live from GitHub, never
   * stored) and checks what the PR adds: functions identical to existing
   * ones, calls inside loops, and new exports nothing uses.
   */
  private async headFlags(
    scanId: string,
    installationId: string,
    base: string,
    headSha: string,
    ghFiles: GhPullFileDetail[],
  ): Promise<Flag[]> {
    const candidates = ghFiles
      .filter(
        (f) =>
          f.status !== 'removed' &&
          CODE_FILE.test(f.filename) &&
          !f.filename.endsWith('.d.ts'),
      )
      .slice(0, PR_REVIEW_LIMITS.headFiles);
    const parsed: {
      path: string;
      ranges: LineRange[];
      analysis: ReturnType<typeof parseFile>;
    }[] = [];
    await Promise.all(
      candidates.map(async (f) => {
        try {
          const encoded = f.filename
            .split('/')
            .map(encodeURIComponent)
            .join('/');
          const file = await this.github.getForInstallation<{
            content?: string;
            encoding?: string;
            size?: number;
          }>(installationId, `${base}/contents/${encoded}?ref=${headSha}`);
          if (
            file.encoding !== 'base64' ||
            !file.content ||
            (file.size ?? 0) > PR_REVIEW_LIMITS.maxFileBytes
          )
            return;
          const text = Buffer.from(file.content, 'base64').toString('utf8');
          parsed.push({
            path: f.filename,
            ranges:
              f.status === 'added'
                ? [{ start: 1, end: Number.MAX_SAFE_INTEGER }]
                : parseHunkRanges(f.patch),
            analysis: parseFile(f.filename, text),
          });
        } catch (error) {
          if (!(error instanceof GithubApiError)) throw error;
        }
      }),
    );
    parsed.sort((a, b) => a.path.localeCompare(b.path));

    const flags: Flag[] = [];
    const short = (path: string) => path.slice(path.lastIndexOf('/') + 1);

    // Duplicates: a changed function whose normalised body matches an existing one.
    const changedFns = parsed.flatMap((p) =>
      p.analysis.symbols
        .filter(
          (sym) =>
            sym.fingerprint &&
            (sym.tokenCount ?? 0) >= PR_REVIEW_LIMITS.minDuplicateTokens &&
            overlaps(p.ranges, sym.startLine, sym.endLine),
        )
        .map((sym) => ({ path: p.path, sym })),
    );
    if (changedFns.length) {
      const twins = await this.prisma.codeSymbol.findMany({
        where: {
          scanId,
          fingerprint: {
            in: changedFns.map((c) => c.sym.fingerprint as string),
          },
        },
        select: {
          qualifiedName: true,
          fingerprint: true,
          startLine: true,
          file: { select: { path: true } },
        },
        take: 200,
      });
      for (const { path, sym } of changedFns) {
        const twin = twins.find(
          (t) =>
            t.fingerprint === sym.fingerprint &&
            !(t.file.path === path && t.qualifiedName === sym.qualifiedName),
        );
        if (!twin) continue;
        flags.push({
          kind: 'duplicate',
          path,
          line: sym.startLine,
          message: `\`${sym.qualifiedName}\` (${short(path)}:${sym.startLine}) looks identical to existing \`${twin.qualifiedName}\` in \`${short(twin.file.path)}:${twin.startLine}\`: reuse it?`,
        });
        if (flags.length >= 5) break;
      }
    }

    // N+1: network/database calls inside loops in the changed code.
    for (const p of parsed) {
      for (const call of p.analysis.apiCalls) {
        if (call.kind !== 'loop' || !overlaps(p.ranges, call.line, call.line))
          continue;
        const owner = p.analysis.symbols[call.symbol];
        flags.push({
          kind: 'n_plus_one',
          path: p.path,
          line: call.line,
          message: `\`${call.callee}()\` runs once per item inside a loop${owner ? ` in \`${owner.qualifiedName}\`` : ''} (${short(p.path)}:${call.line}): batch it or fetch once outside the loop`,
        });
      }
    }

    // New exports that nothing in the PR (or the repo before it) uses.
    const newExports = parsed.flatMap((p) =>
      isTestPath(p.path) || isConfigPath(p.path) || isConventionalEntry(p.path)
        ? []
        : p.analysis.symbols
            .filter(
              (sym) =>
                sym.exported &&
                !sym.isDefault &&
                !sym.className &&
                sym.decorators.length === 0 &&
                overlaps(p.ranges, sym.startLine, sym.startLine),
            )
            .map((sym) => ({ path: p.path, sym })),
    );
    if (newExports.length) {
      const known = await this.prisma.codeSymbol.findMany({
        where: { scanId, name: { in: newExports.map((n) => n.sym.name) } },
        select: { name: true },
      });
      const existed = new Set(known.map((k) => k.name));
      let unused = 0;
      for (const { path, sym } of newExports) {
        if (existed.has(sym.name)) continue;
        const usedElsewhere = parsed.some(
          (p) =>
            p.path !== path &&
            p.analysis.imports.some((i) =>
              i.bindings.some((b) => b.imported === sym.name),
            ),
        );
        const usedHere = parsed
          .find((p) => p.path === path)
          ?.analysis.references.some(
            (r) => r.target.type === 'name' && r.target.name === sym.name,
          );
        const duplicate = flags.some(
          (f) =>
            f.kind === 'duplicate' &&
            f.path === path &&
            f.line === sym.startLine,
        );
        if (usedElsewhere || usedHere || duplicate) continue;
        flags.push({
          kind: 'unused_export',
          path,
          line: sym.startLine,
          message: `\`${sym.name}\` (${short(path)}:${sym.startLine}) is new and exported, but nothing uses it yet`,
        });
        if (++unused >= 3) break;
      }
    }
    return flags;
  }

  // ─── GitHub comment ─────────────────────────────────────────────────────

  private async findOwnComment(
    installationId: string,
    base: string,
    number: number,
  ): Promise<string | null> {
    const comments = await this.github.getForInstallation<GhComment[]>(
      installationId,
      `${base}/issues/${number}/comments?per_page=100`,
    );
    const mine = comments.find((c) => c.body?.includes(COMMENT_MARKER));
    return mine ? String(mine.id) : null;
  }

  private async postComment(
    installationId: string,
    base: string,
    number: number,
    body: string,
  ): Promise<string> {
    const created = await this.github.writeForInstallation<GhComment>(
      installationId,
      `${base}/issues/${number}/comments`,
      'POST',
      { body },
    );
    return String(created.id);
  }
}
