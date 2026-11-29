import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  DecisionStatus,
  GithubInstallation,
  InstallationStatus,
  Prisma,
  PullRequestState,
  Repository,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../../core/jobs/jobs.types';
import {
  GithubApiError,
  GithubApiService,
  PUBLIC_INSTALLATION_ID,
} from '../github/github-api.service';
import {
  extractDecisions,
  type DecisionDraft,
  linkedIssueNumbers,
  revertedNumber,
} from './decisions';
import type {
  GhCommit,
  GhCommitDetail,
  GhIssue,
  GhIssueComment,
  GhPull,
  GhPullFile,
  GhReviewComment,
} from './github-history.types';

/** Limits per sync, sized for GitHub's 5,000 requests/hour per installation. */
export const HISTORY_LIMITS = {
  /** Pull requests read per sync (newest updated first). */
  maxPulls: 300,
  /** Only merged pull requests (closed and open ones are skipped, not counted). */
  mergedOnly: false,
  /** Pages of the pull request list read at most (100 per page). */
  pullPages: 10,
  /** Pull requests read at once. */
  pullConcurrency: 4,
  filePages: 3,
  reviewCommentPages: 2,
  issueCommentPages: 1,
  commitPages: 1,
  issuesPerPull: 5,
  /**
   * Default-branch commits read for history search, co-change and the
   * "would have warned" report: the last `commitDays` days, at most
   * `maxCommits`. The report needs months, not a count: 300 commits is a
   * few weeks in a busy repo. The first sync costs one GitHub call per
   * commit; later syncs only read what is new.
   */
  maxCommits: 1500,
  commitDays: 365,
  /** Commits saved per database batch (progress survives a rate limit). */
  commitBatch: 50,
  /** Commit detail requests in flight at once. */
  commitConcurrency: 5,
  /** Paths kept per commit (huge commits say little about any one file). */
  pathsPerCommit: 100,
};

/**
 * Public repo pages (no signup) share one GitHub token across every visitor:
 * read less history per repository so the token's hourly budget lasts, and
 * so big repositories (hoppscotch) finish in a minute or two. The last 100
 * merged pull requests carry the "why"; open, closed and bot churn don't.
 */
export const PUBLIC_HISTORY = {
  maxPulls: 100,
  mergedOnly: true,
  pullPages: 3,
  maxCommits: 100,
};

/** A running sync refreshes its lock (historySyncBeatAt) this often. */
export const HISTORY_BEAT_MS = 30_000;
/** A lock not refreshed for this long belongs to a process that died. */
export const HISTORY_STALE_MS = 3 * 60_000;
/** While a sync runs somewhere, look for dropped ones again this often. */
const HISTORY_RECHECK_MS = 2 * 60_000;

/** This process lost the sync's lock to another one: stop quietly. */
class LostLock extends Error {}

interface Lock {
  at: Date;
  lost: boolean;
  pending: Promise<unknown>;
}
const historyLimits = (repo: {
  installation: { installationId: string } | null;
}) =>
  repo.installation?.installationId === PUBLIC_INSTALLATION_ID
    ? { ...HISTORY_LIMITS, ...PUBLIC_HISTORY }
    : HISTORY_LIMITS;

type RepoWithInstallation = Repository & {
  installation: GithubInstallation | null;
};

export interface SyncResult {
  pulls: number;
  decisions: number;
}

/**
 * The history miner. Reads pull requests, their files, review discussion,
 * commits and linked issues from GitHub (read-only, installation token),
 * upserts them by GitHub id so re-syncing is idempotent, and extracts
 * candidate decisions (the "why"). Incremental: only PRs updated since the
 * last successful sync are read again.
 */
@Injectable()
export class HistorySyncService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(HistorySyncService.name);
  private recheck?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.jobs.enabled) return;
    await this.jobs.process(
      'history-sync',
      ({ repositoryId, full }) =>
        this.syncRepository(repositoryId, full ?? false).then(() => undefined),
      { retryLimit: 2, expireInSeconds: 30 * 60 },
    );
    await this.jobs.process(
      'history-sync-pr',
      ({ repositoryId, number }) =>
        this.syncPullRequest(repositoryId, number).then(() => undefined),
      { retryLimit: 2, expireInSeconds: 5 * 60 },
    );
    await this.recoverInterrupted();
    await this.recheckWhileRunning();
  }

  onModuleDestroy(): void {
    if (this.recheck) clearTimeout(this.recheck);
  }

  /**
   * History syncs whose process died mid-run (a deploy): their lock went
   * stale. The queue would only retry the job once it expires (30 min), so
   * the sync is started again here, in this process. Returns how many.
   */
  async recoverInterrupted(repositoryId?: string): Promise<number> {
    const dropped = await this.prisma.repository.findMany({
      where: {
        ...(repositoryId ? { id: repositoryId } : {}),
        historySyncBeatAt: { lt: new Date(Date.now() - HISTORY_STALE_MS) },
      },
      select: { id: true, fullName: true },
    });
    for (const repo of dropped) {
      this.logger.log(`history ${repo.fullName}: interrupted, starting again`);
      void this.syncRepository(repo.id).catch((err: unknown) =>
        this.logger.warn(
          `history ${repo.fullName}: recovery failed: ${String(err)}`,
        ),
      );
    }
    return dropped.length;
  }

  /**
   * While a sync runs (here or in another process), check for dropped ones
   * again in HISTORY_RECHECK_MS; stops when none run, so an idle server
   * leaves the database alone.
   */
  async recheckWhileRunning(): Promise<void> {
    const running = await this.prisma.repository.count({
      where: { historySyncBeatAt: { not: null } },
    });
    if (!running || this.recheck) return;
    this.recheck = setTimeout(() => {
      this.recheck = undefined;
      this.recoverInterrupted()
        .then(() => this.recheckWhileRunning())
        .catch((err: unknown) =>
          this.logger.warn(`History recheck failed: ${String(err)}`),
        );
    }, HISTORY_RECHECK_MS);
    this.recheck.unref();
  }

  enqueue(repositoryId: string, full = false): Promise<string | null> {
    return this.jobs.enqueue(
      'history-sync',
      { repositoryId, full },
      { singletonKey: repositoryId },
    );
  }

  /**
   * First run: right after a repository's history is mined for the first
   * time, the PR bot reviews its newest open pull request, so a new team sees
   * Synapse on real work within minutes instead of waiting for the next PR.
   */
  private async firstReview(repo: {
    id: string;
    prBotEnabled: boolean;
  }): Promise<void> {
    if (!repo.prBotEnabled) return;
    const latest = await this.prisma.pullRequest.findFirst({
      where: { repositoryId: repo.id, state: PullRequestState.OPEN },
      orderBy: { githubCreatedAt: 'desc' },
      select: { number: true },
    });
    if (!latest) return;
    await this.jobs.enqueue(
      'pr-review',
      { repositoryId: repo.id, number: latest.number },
      { singletonKey: `${repo.id}:${latest.number}` },
    );
  }

  /**
   * @param full ignore the watermark and re-read every PR (manual "Sync
   * history"): refreshes candidate decisions when extraction rules improve.
   */
  async syncRepository(
    repositoryId: string,
    full = false,
  ): Promise<SyncResult | null> {
    const repo = await this.loadRepository(repositoryId);
    if (!repo) return null;
    // One sync per repository at a time, across processes (see claim).
    const lock = await this.claim(repo.id);
    if (!lock) {
      this.logger.log(`history ${repo.fullName}: already syncing elsewhere`);
      return null;
    }
    const beat = setInterval(
      () => this.refresh(repo.id, lock),
      HISTORY_BEAT_MS,
    );
    beat.unref();
    const installationId = repo.installation?.installationId as string;
    const startedAt = new Date();
    const since =
      repo.historySyncedAt && !full
        ? repo.historySyncedAt.getTime() - 60_000
        : null;
    const result: SyncResult = { pulls: 0, decisions: 0 };
    const limits = historyLimits(repo);
    const owned = () => {
      if (lock.lost) throw new LostLock();
    };

    try {
      const listing = limits.mergedOnly ? 'closed' : 'all';
      outer: for (
        let page = 1;
        page <= limits.pullPages && result.pulls < limits.maxPulls;
        page++
      ) {
        const pulls = await this.get<GhPull[]>(
          installationId,
          `${base(repo)}/pulls?state=${listing}&sort=updated&direction=desc&per_page=100&page=${page}`,
        );
        // This page's pull requests to read, in order, up to the cap.
        const take: GhPull[] = [];
        let older = false;
        for (const pull of pulls) {
          if (since !== null && new Date(pull.updated_at).getTime() < since) {
            older = true;
            break;
          }
          if (limits.mergedOnly && !pull.merged_at) continue;
          take.push(pull);
          if (result.pulls + take.length >= limits.maxPulls) break;
        }
        for (let i = 0; i < take.length; i += limits.pullConcurrency) {
          owned();
          const counts = await Promise.all(
            take
              .slice(i, i + limits.pullConcurrency)
              .map((pull) => this.processPullOnce(repo, installationId, pull)),
          );
          for (const n of counts) result.decisions += n;
          result.pulls += counts.length;
        }
        if (older || pulls.length < 100) break outer;
      }
      owned();
      const commits = await this.syncCommits(repo, installationId);
      owned();
      await this.prisma.repository.update({
        where: { id: repo.id },
        data: { historySyncedAt: startedAt, historySyncError: null },
      });
      this.logger.log(
        `history ${repo.fullName}: ${result.pulls} PRs, ${commits} commits, ${result.decisions} new decisions`,
      );
      if (!repo.historySyncedAt) await this.firstReview(repo);
      return result;
    } catch (error) {
      if (error instanceof LostLock) {
        // Another process took the sync over; its result stands.
        this.logger.warn(`history ${repo.fullName}: taken over, stopping`);
        return null;
      }
      await this.prisma.repository.update({
        where: { id: repo.id },
        data: { historySyncError: describeError(error) },
      });
      throw error; // let the queue retry (rate limits, GitHub hiccups)
    } finally {
      clearInterval(beat);
      await this.release(repo.id, lock);
    }
  }

  /**
   * Takes the repository's sync lock: free, or stale (its process stopped
   * beating). Null when a live sync holds it.
   */
  private async claim(repositoryId: string): Promise<Lock | null> {
    const at = new Date();
    const { count } = await this.prisma.repository.updateMany({
      where: {
        id: repositoryId,
        OR: [
          { historySyncBeatAt: null },
          {
            historySyncBeatAt: {
              lt: new Date(at.getTime() - HISTORY_STALE_MS),
            },
          },
        ],
      },
      data: { historySyncBeatAt: at },
    });
    return count ? { at, lost: false, pending: Promise.resolve() } : null;
  }

  /** Heartbeat: moves the lock forward, or notices it was taken over. */
  private refresh(repositoryId: string, lock: Lock): void {
    const next = new Date();
    lock.pending = this.prisma.repository
      .updateMany({
        where: { id: repositoryId, historySyncBeatAt: lock.at },
        data: { historySyncBeatAt: next },
      })
      .then(({ count }) => {
        if (count) lock.at = next;
        else lock.lost = true;
      })
      .catch((err: unknown) =>
        this.logger.warn(
          `history ${repositoryId}: heartbeat failed: ${String(err)}`,
        ),
      );
  }

  private async release(repositoryId: string, lock: Lock): Promise<void> {
    await lock.pending;
    if (lock.lost) return;
    await this.prisma.repository
      .updateMany({
        where: { id: repositoryId, historySyncBeatAt: lock.at },
        data: { historySyncBeatAt: null },
      })
      .catch((err: unknown) =>
        this.logger.warn(
          `history ${repositoryId}: unlock failed: ${String(err)}`,
        ),
      );
  }

  /**
   * processPull, read in parallel with others: two pull requests linking the
   * same issue can race on its row, so a unique-key clash is retried once.
   */
  private async processPullOnce(
    repo: RepoWithInstallation,
    installationId: string,
    pull: GhPull,
  ): Promise<number> {
    try {
      return await this.processPull(repo, installationId, pull);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return this.processPull(repo, installationId, pull);
      throw error;
    }
  }

  /**
   * The default branch's recent commits with the files each changed: what
   * plan_change learns from in repos that commit without PRs ("refund" in a
   * message → the files it touched), and which files change together.
   * Incremental: stops at the first commit already read.
   */
  async syncCommits(
    repo: RepoWithInstallation,
    installationId: string,
  ): Promise<number> {
    const limits = historyLimits(repo);
    const oldest = Date.now() - limits.commitDays * 24 * 3600 * 1000;
    // Newest first. Stop at the first commit already read, at the window's
    // edge, or at the cap; merges carry no change of their own.
    const fresh: GhCommit[] = [];
    let listed = 0;
    outer: for (let page = 1; listed < limits.maxCommits; page++) {
      const batch = await this.get<GhCommit[]>(
        installationId,
        `${base(repo)}/commits?sha=${encodeURIComponent(repo.defaultBranch)}&per_page=100&page=${page}`,
      );
      const known = new Set(
        (
          await this.prisma.commitRef.findMany({
            where: {
              repositoryId: repo.id,
              sha: { in: batch.map((c) => c.sha) },
              NOT: { paths: { isEmpty: true } },
            },
            select: { sha: true },
          })
        ).map((c) => c.sha),
      );
      for (const c of batch) {
        const at = c.commit.author?.date;
        if (known.has(c.sha) || (at && new Date(at).getTime() < oldest))
          break outer;
        if (++listed > limits.maxCommits) break outer;
        if ((c.parents?.length ?? 1) <= 1) fresh.push(c);
      }
      if (batch.length < 100) break;
    }
    // Oldest first, saved in batches: if GitHub rate-limits us halfway, the
    // saved part is the oldest stretch, so the retry (which stops at the
    // newest commit it knows) still reads every commit after it.
    fresh.reverse();
    for (let i = 0; i < fresh.length; i += limits.commitBatch)
      await this.saveCommits(
        repo,
        installationId,
        fresh.slice(i, i + limits.commitBatch),
      );
    return fresh.length;
  }

  /** Reads each commit's changed files and stores the commits in one batch. */
  private async saveCommits(
    repo: RepoWithInstallation,
    installationId: string,
    fresh: GhCommit[],
  ): Promise<void> {
    const withPaths: { commit: GhCommit; paths: string[] }[] = [];
    for (let i = 0; i < fresh.length; i += HISTORY_LIMITS.commitConcurrency) {
      const details = await Promise.all(
        fresh
          .slice(i, i + HISTORY_LIMITS.commitConcurrency)
          .map((c) =>
            this.optional<GhCommitDetail>(
              installationId,
              `${base(repo)}/commits/${c.sha}`,
            ),
          ),
      );
      for (const [k, detail] of details.entries()) {
        const c = fresh[i + k];
        const paths = (detail?.files ?? [])
          .map((f) => f.filename)
          .slice(0, HISTORY_LIMITS.pathsPerCommit);
        if (paths.length) withPaths.push({ commit: c, paths });
      }
    }
    // One batch instead of a database round trip per commit.
    await this.prisma.$transaction(
      withPaths.map(({ commit: c, paths }) =>
        this.prisma.commitRef.upsert({
          where: { repositoryId_sha: { repositoryId: repo.id, sha: c.sha } },
          update: { paths },
          create: {
            repositoryId: repo.id,
            sha: c.sha,
            message: c.commit.message,
            authorLogin: c.author?.login ?? null,
            authorName: c.commit.author?.name ?? null,
            committedAt: new Date(c.commit.author?.date ?? Date.now()),
            paths,
          },
        }),
      ),
    );
  }

  async syncPullRequest(repositoryId: string, number: number): Promise<number> {
    const repo = await this.loadRepository(repositoryId);
    if (!repo) return 0;
    const installationId = repo.installation?.installationId as string;
    const pull = await this.get<GhPull>(
      installationId,
      `${base(repo)}/pulls/${number}`,
    );
    return this.processPull(repo, installationId, pull);
  }

  /** Stores one PR with its files, discussion, commits, issues; returns new decisions. */
  async processPull(
    repo: RepoWithInstallation,
    installationId: string,
    pull: GhPull,
  ): Promise<number> {
    const prPath = `${base(repo)}/pulls/${pull.number}`;
    const revertsNumber = revertedNumber(pull.title, pull.body);
    const data = {
      title: pull.title.slice(0, 1000),
      body: pull.body,
      state: pull.merged_at
        ? PullRequestState.MERGED
        : pull.state === 'closed'
          ? PullRequestState.CLOSED
          : PullRequestState.OPEN,
      authorLogin: pull.user?.login ?? null,
      baseBranch: pull.base?.ref ?? null,
      headSha: pull.head?.sha ?? null,
      mergeCommitSha: pull.merge_commit_sha,
      htmlUrl: pull.html_url,
      revertsNumber,
      githubCreatedAt: new Date(pull.created_at),
      mergedAt: pull.merged_at ? new Date(pull.merged_at) : null,
      closedAt: pull.closed_at ? new Date(pull.closed_at) : null,
      syncedAt: new Date(),
    };
    const pr = await this.prisma.pullRequest.upsert({
      where: {
        repositoryId_number: { repositoryId: repo.id, number: pull.number },
      },
      create: { repositoryId: repo.id, number: pull.number, ...data },
      update: data,
    });

    const files = await this.pages<GhPullFile>(
      installationId,
      `${prPath}/files`,
      HISTORY_LIMITS.filePages,
    );
    await this.prisma.$transaction([
      this.prisma.pullRequestFile.deleteMany({
        where: { pullRequestId: pr.id },
      }),
      this.prisma.pullRequestFile.createMany({
        data: files.map((f) => ({
          pullRequestId: pr.id,
          repositoryId: repo.id,
          path: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
        })),
        skipDuplicates: true,
      }),
    ]);

    const reviews = await this.pages<GhReviewComment>(
      installationId,
      `${prPath}/comments`,
      HISTORY_LIMITS.reviewCommentPages,
    );
    const conversation = await this.pages<GhIssueComment>(
      installationId,
      `${base(repo)}/issues/${pull.number}/comments`,
      HISTORY_LIMITS.issueCommentPages,
    );
    await this.prisma.reviewComment.createMany({
      data: [
        ...reviews.map((c) => ({
          pullRequestId: pr.id,
          githubCommentId: String(c.id),
          path: c.path,
          line: c.line ?? c.original_line,
          body: c.body,
          authorLogin: c.user?.login ?? null,
          githubCreatedAt: new Date(c.created_at),
        })),
        ...conversation
          .filter((c) => c.body)
          .map((c) => ({
            pullRequestId: pr.id,
            githubCommentId: `issue-${c.id}`,
            path: null,
            line: null,
            body: c.body as string,
            authorLogin: c.user?.login ?? null,
            githubCreatedAt: new Date(c.created_at),
          })),
      ],
      skipDuplicates: true,
    });

    const commits = await this.pages<GhCommit>(
      installationId,
      `${prPath}/commits`,
      HISTORY_LIMITS.commitPages,
    );
    if (commits.length) {
      await this.prisma.commitRef.createMany({
        data: commits.map((c) => ({
          repositoryId: repo.id,
          sha: c.sha,
          message: c.commit.message,
          authorLogin: c.author?.login ?? null,
          authorName: c.commit.author?.name ?? null,
          committedAt: new Date(c.commit.author?.date ?? pull.created_at),
          pullRequestId: pr.id,
        })),
        skipDuplicates: true,
      });
      await this.prisma.commitRef.updateMany({
        where: {
          repositoryId: repo.id,
          sha: { in: commits.map((c) => c.sha) },
          pullRequestId: null,
        },
        data: { pullRequestId: pr.id },
      });
    }

    // Linked issues: fetch them together, then save them in one batch.
    const numbers = linkedIssueNumbers(
      `${pull.title}\n${pull.body ?? ''}`,
      repo.fullName,
    ).slice(0, HISTORY_LIMITS.issuesPerPull);
    const issues = (
      await Promise.all(
        numbers.map((number) =>
          this.optional<GhIssue>(
            installationId,
            `${base(repo)}/issues/${number}`,
          ),
        ),
      )
    ).filter((issue): issue is GhIssue => !!issue && !issue.pull_request);
    if (issues.length) {
      const syncedAt = new Date();
      const rows = await this.prisma.$transaction(
        issues.map((issue) => {
          const issueData = {
            title: issue.title.slice(0, 1000),
            body: issue.body,
            state: issue.state,
            htmlUrl: issue.html_url,
            syncedAt,
          };
          return this.prisma.issueRef.upsert({
            where: {
              repositoryId_number: {
                repositoryId: repo.id,
                number: issue.number,
              },
            },
            create: {
              repositoryId: repo.id,
              number: issue.number,
              ...issueData,
            },
            update: issueData,
          });
        }),
      );
      await this.prisma.pullRequestIssue.createMany({
        data: rows.map((row) => ({ pullRequestId: pr.id, issueId: row.id })),
        skipDuplicates: true,
      });
    }

    return this.saveDecisions(
      repo.id,
      pr.id,
      {
        number: pull.number,
        title: pull.title,
        body: pull.body,
        htmlUrl: pull.html_url,
        merged: !!pull.merged_at,
        revertsNumber,
      },
      files,
      reviews,
    );
  }

  /** Creates candidate decisions that don't exist yet (confirmed/rejected ones are never touched). */
  private async saveDecisions(
    repositoryId: string,
    pullRequestId: string,
    pull: Parameters<typeof extractDecisions>[0],
    files: GhPullFile[],
    reviews: GhReviewComment[],
  ): Promise<number> {
    const drafts = extractDecisions(pull, files, reviews);
    if (!drafts.length) return 0;

    const existing = await this.prisma.decision.findMany({
      where: { pullRequestId },
      select: { id: true, source: true, reviewCommentId: true, status: true },
    });
    const commentRows = await this.prisma.reviewComment.findMany({
      where: { pullRequestId },
      select: { id: true, githubCommentId: true },
    });
    const commentId = new Map(
      commentRows.map((c) => [c.githubCommentId, c.id]),
    );
    const byKey = new Map(
      existing.map((d) => [`${d.source}:${d.reviewCommentId ?? ''}`, d]),
    );
    const seen = new Set<string>();

    // Decide what to do with each draft first, then write it all at once.
    const refresh: { id: string; draft: DecisionDraft }[] = [];
    const create: { draft: DecisionDraft; reviewCommentId: string | null }[] =
      [];
    for (const draft of drafts) {
      const reviewCommentId = draft.githubCommentId
        ? (commentId.get(draft.githubCommentId) ?? null)
        : null;
      const key = `${draft.source}:${reviewCommentId ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const current = byKey.get(key);
      // Refresh suggestions with the latest rules; never touch what a human decided.
      if (current?.status === DecisionStatus.CANDIDATE)
        refresh.push({ id: current.id, draft });
      else if (!current) create.push({ draft, reviewCommentId });
    }
    if (!refresh.length && !create.length) return 0;

    await this.prisma.$transaction([
      this.prisma.decisionLink.deleteMany({
        where: { decisionId: { in: refresh.map((r) => r.id) } },
      }),
      ...refresh.map(({ id, draft }) =>
        this.prisma.decision.update({
          where: { id },
          data: {
            summary: draft.summary,
            rationale: draft.rationale,
            sourceUrl: draft.sourceUrl,
            links: { create: draft.links },
          },
        }),
      ),
      ...create.map(({ draft, reviewCommentId }) =>
        this.prisma.decision.create({
          data: {
            repositoryId,
            pullRequestId,
            reviewCommentId,
            source: draft.source,
            status: DecisionStatus.CANDIDATE,
            summary: draft.summary,
            rationale: draft.rationale,
            sourceUrl: draft.sourceUrl,
            links: { create: draft.links },
          },
        }),
      ),
    ]);
    return create.length;
  }

  // ─── helpers ────────────────────────────────────────────────────────────

  private async loadRepository(
    repositoryId: string,
  ): Promise<RepoWithInstallation | null> {
    const repo = await this.prisma.repository.findUnique({
      where: { id: repositoryId },
      include: { installation: true },
    });
    if (!repo) return null;
    if (
      !repo.installation ||
      repo.installation.status !== InstallationStatus.ACTIVE
    ) {
      await this.prisma.repository.update({
        where: { id: repo.id },
        data: {
          historySyncError:
            "This repository isn't connected through an active Synapse GitHub App installation.",
        },
      });
      return null;
    }
    return repo;
  }

  private get<T>(installationId: string, path: string): Promise<T> {
    return this.github.getForInstallation<T>(installationId, path);
  }

  /** A resource that may legitimately be missing (deleted issue, no access). */
  private async optional<T>(
    installationId: string,
    path: string,
  ): Promise<T | null> {
    try {
      return await this.get<T>(installationId, path);
    } catch (error) {
      if (
        error instanceof GithubApiError &&
        (error.status === 404 || error.status === 410)
      ) {
        return null;
      }
      throw error;
    }
  }

  private async pages<T>(
    installationId: string,
    path: string,
    maxPages: number,
  ): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const batch = await this.get<T[]>(
        installationId,
        `${path}?per_page=100&page=${page}`,
      );
      items.push(...batch);
      if (batch.length < 100) break;
    }
    return items;
  }
}

function base(repo: Repository): string {
  return `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
}

function describeError(error: unknown): string {
  if (error instanceof GithubApiError) {
    if (error.status === 429)
      return 'GitHub rate limit reached. Retrying automatically in a few minutes.';
    if (error.status === 403 || error.status === 404) {
      return 'GitHub denied access. Make sure the Synapse app has read access to pull requests and issues.';
    }
    return `GitHub request failed (${error.status}).`;
  }
  return 'History sync failed unexpectedly.';
}
