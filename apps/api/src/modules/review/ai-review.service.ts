import { Injectable, Logger } from '@nestjs/common';
import { PrFlagOutcome, RepositoryVisibility } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { GithubApiService } from '../github/github-api.service';
import { PlansService } from '../plans/plans.service';
import { reviewPullRequest } from './engine';
import { flagsFromEnv, limitsFromEnv, modelsFromEnv } from './flags';
import { GithubReviewSource } from './github-source';
import { BudgetExceededError, QuotaExhaustedError } from './llm';
import {
  findingKey,
  keyOfComment,
  renderAiSection,
  renderInlineComment,
  whatChanged,
} from './pr-comments';
import {
  addedLines,
  commentable,
  fixedFlags,
  toUnifiedDiff,
  type GhFile,
} from './review-diff';
import { reviewBotEnabled, ReviewLlmService } from './review-llm.service';
import {
  ignoreMatcher,
  parseSynapseConfig,
  type SynapseConfig,
} from './synapse-config';
import { trivialReason } from './trivial';
import type { ReviewFinding } from './types';

export const AI_REVIEW_KIND = 'ai_review';
/** 👎 comments fed back to the reviewer as "don't flag", newest first. */
const DONT_FLAG_LIMIT = 15;

export interface AiReviewRequest {
  repo: {
    id: string;
    workspaceId: string;
    owner: string;
    name: string;
    visibility: RepositoryVisibility;
  };
  installationId: string;
  number: number;
  title: string;
  body?: string | null;
  baseSha: string;
  headSha: string;
  files: GhFile[];
  /** Head of the last reviewed push (null: first review). */
  previousSha: string | null;
}

export interface AiReviewOutcome {
  /** Markdown appended to the PR bot's top comment. */
  section: string;
  findings: ReviewFinding[];
  posted: number;
  fixed: number;
  skipped?: string;
  inr?: number;
}

interface GhReviewComment {
  id: number;
  body?: string | null;
  path?: string;
  line?: number | null;
  reactions?: { '+1'?: number; '-1'?: number };
}

const enc = encodeURIComponent;

/**
 * The AI half of the PR bot (REVIEW_PR_BOT=1): runs the review engine on a
 * push, posts new findings as inline comments (one GitHub review, with
 * one-click suggestions), never repeats a posted finding, resolves the
 * threads of findings the push fixed, reads 👍/👎 on its comments and turns
 * 👎 into the repository's "don't flag" list. Returns the summary block
 * for the top comment. Never throws: a failure becomes "skipped".
 */
@Injectable()
export class AiReviewService {
  private readonly logger = new Logger(AiReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
    private readonly plans: PlansService,
    private readonly llms: ReviewLlmService,
  ) {}

  get enabled(): boolean {
    return reviewBotEnabled();
  }

  private base(r: AiReviewRequest['repo']) {
    return `/repos/${enc(r.owner)}/${enc(r.name)}`;
  }

  async loadConfig(
    req: Pick<AiReviewRequest, 'repo' | 'installationId' | 'headSha'>,
  ): Promise<{ config: SynapseConfig; errors: string[] }> {
    try {
      const file = await this.github.getForInstallation<{
        content?: string;
        encoding?: string;
      }>(
        req.installationId,
        `${this.base(req.repo)}/contents/.synapse.yml?ref=${enc(req.headSha)}`,
      );
      const text =
        file.content && file.encoding === 'base64'
          ? Buffer.from(file.content, 'base64').toString('utf8')
          : null;
      return parseSynapseConfig(text);
    } catch {
      return parseSynapseConfig(null); // no file (404) = defaults
    }
  }

  /** The repository's "don't flag" list: AI comments its team gave 👎. */
  async dontFlag(repositoryId: string): Promise<string[]> {
    const rows = await this.prisma.prFlag.findMany({
      where: {
        repositoryId,
        kind: AI_REVIEW_KIND,
        thumbsDown: { gt: 0 },
        message: { not: null },
      },
      orderBy: { raisedAt: 'desc' },
      select: { message: true, thumbsUp: true, thumbsDown: true },
      take: DONT_FLAG_LIMIT * 2,
    });
    return rows
      .filter((r) => r.thumbsDown > r.thumbsUp && r.message)
      .slice(0, DONT_FLAG_LIMIT)
      .map((r) => r.message!);
  }

  /** Reads 👍/👎 on this PR's inline comments and stores them on PrFlag. */
  async syncReactions(req: AiReviewRequest): Promise<void> {
    const flags = await this.prisma.prFlag.findMany({
      where: {
        repositoryId: req.repo.id,
        number: req.number,
        kind: AI_REVIEW_KIND,
      },
      select: { key: true, thumbsUp: true, thumbsDown: true },
    });
    if (!flags.length) return;
    const known = new Map(flags.map((f) => [f.key, f]));
    for (let page = 1; page <= 3; page++) {
      const comments = await this.github.getForInstallation<GhReviewComment[]>(
        req.installationId,
        `${this.base(req.repo)}/pulls/${req.number}/comments?per_page=100&page=${page}`,
      );
      for (const c of comments) {
        const key = keyOfComment(c.body);
        const flag = key ? known.get(key) : undefined;
        if (!key || !flag) continue;
        const up = c.reactions?.['+1'] ?? 0;
        const down = c.reactions?.['-1'] ?? 0;
        if (up === flag.thumbsUp && down === flag.thumbsDown) continue;
        await this.prisma.prFlag.update({
          where: {
            repositoryId_number_key: {
              repositoryId: req.repo.id,
              number: req.number,
              key,
            },
          },
          data: { thumbsUp: up, thumbsDown: down, commentId: String(c.id) },
        });
      }
      if (comments.length < 100) break;
    }
  }

  /** The PR's merge base (what GitHub diffs against); falls back to base. */
  private async mergeBase(req: AiReviewRequest): Promise<string> {
    try {
      const c = await this.github.getForInstallation<{
        merge_base_commit?: { sha: string };
      }>(
        req.installationId,
        `${this.base(req.repo)}/compare/${enc(req.baseSha)}...${enc(req.headSha)}`,
      );
      return c.merge_base_commit?.sha ?? req.baseSha;
    } catch {
      return req.baseSha;
    }
  }

  /** Files changed since the last reviewed head; null after a force-push. */
  private async sinceLast(req: AiReviewRequest): Promise<GhFile[] | null> {
    if (!req.previousSha || req.previousSha === req.headSha) return null;
    try {
      const c = await this.github.getForInstallation<{
        status?: string;
        files?: GhFile[];
      }>(
        req.installationId,
        `${this.base(req.repo)}/compare/${enc(req.previousSha)}...${enc(req.headSha)}`,
      );
      // "diverged" = history rewritten: review everything again.
      if (c.status && c.status !== 'ahead') return null;
      return c.files ?? [];
    } catch {
      return null;
    }
  }

  private skip(req: AiReviewRequest, reason: string): AiReviewOutcome {
    return {
      section: renderAiSection({
        whatChanged: whatChanged(
          req.files.map((f) => ({
            filename: f.filename,
            additions: f.additions ?? 0,
            deletions: f.deletions ?? 0,
          })),
        ),
        findings: [],
        newCount: 0,
        fixedCount: 0,
        skipped: reason,
      }),
      findings: [],
      posted: 0,
      fixed: 0,
      skipped: reason,
    };
  }

  async review(req: AiReviewRequest): Promise<AiReviewOutcome | null> {
    if (!this.enabled) return null;
    try {
      return await this.run(req);
    } catch (error) {
      this.logger.warn(`AI review failed on #${req.number}: ${String(error)}`);
      return this.skip(
        req,
        'the AI review failed; it will run again on the next push',
      );
    }
  }

  private async run(req: AiReviewRequest): Promise<AiReviewOutcome> {
    const { config, errors: configErrors } = await this.loadConfig(req);
    if (!config.enabled) return this.skip(req, 'turned off in .synapse.yml');
    const trivial = trivialReason(req.files);
    if (trivial) return this.skip(req, trivial);
    const key = await this.llms.choose(req.repo);
    if (!key.ok) return this.skip(req, key.reason);

    const since = await this.sinceLast(req);
    // A push with no new code changes (e.g. only a merge of base) costs nothing.
    if (since && !since.some((f) => f.patch)) {
      return this.skip(req, 'no new code since the last review');
    }
    if (!(await this.plans.useAiReview(req.repo.workspaceId)))
      return this.skip(
        req,
        "this workspace's AI reviews for the month are used up",
      );

    await this.syncReactions(req).catch((e) =>
      this.logger.warn(`reactions #${req.number}: ${String(e)}`),
    );
    const dontFlag = await this.dontFlag(req.repo.id);
    const mergeBase = await this.mergeBase(req);
    const source = new GithubReviewSource(this.github, this.prisma, {
      repositoryId: req.repo.id,
      installationId: req.installationId,
      owner: req.repo.owner,
      name: req.repo.name,
      base: mergeBase,
      head: req.headSha,
    });
    const onlyLines = since ? addedLines(since) : undefined;

    let result;
    try {
      result = await reviewPullRequest({
        pr: {
          title: req.title,
          body: req.body ?? undefined,
          files: req.files.map((f) => f.filename),
          rules: config.rules,
          dontFlag,
        },
        // Re-review: only files the new commits touched (whole-PR patch for
        // them, so line numbers match); findings off new lines are dropped.
        diff: toUnifiedDiff(
          since
            ? req.files.filter((f) =>
                since.some((s) => s.filename === f.filename),
              )
            : req.files,
        ),
        source,
        llm: key.llm,
        models: modelsFromEnv(),
        flags: flagsFromEnv(),
        limits: limitsFromEnv(),
        ignore: config.ignore.length ? ignoreMatcher(config.ignore) : undefined,
        minSeverity: config.severity ?? undefined,
        onlyLines,
      });
    } catch (error) {
      if (error instanceof BudgetExceededError)
        return this.skip(
          req,
          'the daily AI spending cap is reached; it resets at 00:00 UTC',
        );
      if (error instanceof QuotaExhaustedError)
        return this.skip(
          req,
          "today's AI quota is used up; the next push will be reviewed",
        );
      throw error;
    }

    const findings = result.findings.map((f) => ({ f, key: findingKey(f) }));
    const existing = await this.prisma.prFlag.findMany({
      where: {
        repositoryId: req.repo.id,
        number: req.number,
        kind: AI_REVIEW_KIND,
      },
      select: {
        key: true,
        path: true,
        line: true,
        outcome: true,
        commentId: true,
        threadId: true,
      },
    });
    const postedKeys = new Set(existing.map((e) => e.key));
    const canComment = commentable(req.files);
    const fresh = findings.filter(
      ({ f, key: k }) => !postedKeys.has(k) && canComment(f.file, f.line),
    );

    const posted = await this.postInline(req, fresh);

    // Fixed: open earlier findings on lines this push changed, no longer raised.
    let fixed = 0;
    if (since) {
      const removed = new Set(
        since.filter((f) => f.status === 'removed').map((f) => f.filename),
      );
      const open = existing.filter((e) => e.outcome === PrFlagOutcome.OPEN);
      const gone = fixedFlags(
        open,
        new Set(findings.map((x) => x.key)),
        addedLines(since),
        removed,
      );
      fixed = await this.resolveFixed(
        req,
        gone.map((g) => g.key),
      );
    }

    const stillOpen =
      existing.filter((e) => e.outcome === PrFlagOutcome.OPEN).length - fixed;
    return {
      section:
        renderAiSection({
          whatChanged: whatChanged(
            req.files.map((f) => ({
              filename: f.filename,
              additions: f.additions ?? 0,
              deletions: f.deletions ?? 0,
            })),
          ),
          findings: result.findings,
          newCount: posted,
          fixedCount: fixed,
          configErrors,
        }) +
        (stillOpen > 0 && since
          ? `\n\n<sub>${stillOpen} earlier finding${stillOpen === 1 ? '' : 's'} still open on lines this push didn't touch.</sub>`
          : ''),
      findings: result.findings,
      posted,
      fixed,
      inr: result.cost.inr,
    };
  }

  /** One GitHub review with an inline comment per new finding; records each in PrFlag. */
  private async postInline(
    req: AiReviewRequest,
    fresh: { f: ReviewFinding; key: string }[],
  ): Promise<number> {
    if (!fresh.length) return 0;
    const review = await this.github.writeForInstallation<{ id: number }>(
      req.installationId,
      `${this.base(req.repo)}/pulls/${req.number}/reviews`,
      'POST',
      {
        commit_id: req.headSha,
        event: 'COMMENT',
        body: '',
        comments: fresh.map(({ f, key }) => ({
          path: f.file,
          line: f.line,
          side: 'RIGHT',
          body: renderInlineComment(f, key),
        })),
      },
    );
    // Comment ids, to match reactions and threads later.
    const ids = new Map<string, string>();
    try {
      const comments = await this.github.getForInstallation<GhReviewComment[]>(
        req.installationId,
        `${this.base(req.repo)}/pulls/${req.number}/reviews/${review.id}/comments?per_page=100`,
      );
      for (const c of comments) {
        const k = keyOfComment(c.body);
        if (k) ids.set(k, String(c.id));
      }
    } catch (error) {
      this.logger.warn(`review comments of #${req.number}: ${String(error)}`);
    }
    await this.prisma.prFlag.createMany({
      data: fresh.map(({ f, key }) => ({
        repositoryId: req.repo.id,
        number: req.number,
        kind: AI_REVIEW_KIND,
        key,
        path: f.file,
        line: f.line,
        raisedSha: req.headSha,
        message: f.issue.slice(0, 500),
        commentId: ids.get(key) ?? null,
      })),
      skipDuplicates: true,
    });
    return fresh.length;
  }

  /** Resolves the review threads of fixed findings and marks them ACTED/fixed. */
  private async resolveFixed(
    req: AiReviewRequest,
    keys: string[],
  ): Promise<number> {
    if (!keys.length) return 0;
    const flags = await this.prisma.prFlag.findMany({
      where: {
        repositoryId: req.repo.id,
        number: req.number,
        key: { in: keys },
      },
      select: { key: true, commentId: true, threadId: true },
    });
    const byComment = new Map<string, string>();
    try {
      const data = await this.github.graphqlForInstallation<{
        repository: {
          pullRequest: {
            reviewThreads: {
              nodes: {
                id: string;
                isResolved: boolean;
                comments: { nodes: { databaseId: number }[] };
              }[];
            };
          } | null;
        };
      }>(
        req.installationId,
        `query($owner: String!, $name: String!, $number: Int!) {
          repository(owner: $owner, name: $name) {
            pullRequest(number: $number) {
              reviewThreads(first: 100) { nodes { id isResolved comments(first: 1) { nodes { databaseId } } } }
            }
          }
        }`,
        { owner: req.repo.owner, name: req.repo.name, number: req.number },
      );
      for (const t of data.repository.pullRequest?.reviewThreads.nodes ?? []) {
        const first = t.comments.nodes[0]?.databaseId;
        if (first && !t.isResolved) byComment.set(String(first), t.id);
      }
    } catch (error) {
      this.logger.warn(`review threads of #${req.number}: ${String(error)}`);
    }
    for (const f of flags) {
      const threadId =
        f.threadId ?? (f.commentId ? byComment.get(f.commentId) : undefined);
      if (!threadId) continue;
      try {
        await this.github.graphqlForInstallation(
          req.installationId,
          'mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }',
          { id: threadId },
        );
      } catch (error) {
        this.logger.warn(`resolve thread on #${req.number}: ${String(error)}`);
      }
    }
    const res = await this.prisma.prFlag.updateMany({
      where: {
        repositoryId: req.repo.id,
        number: req.number,
        key: { in: keys },
        outcome: PrFlagOutcome.OPEN,
      },
      data: {
        outcome: PrFlagOutcome.ACTED,
        reason: 'fixed',
        resolvedSha: req.headSha,
        resolvedAt: new Date(),
      },
    });
    return res.count;
  }
}
