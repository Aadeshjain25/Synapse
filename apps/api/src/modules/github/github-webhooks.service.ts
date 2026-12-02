import {
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InstallationStatus,
  Prisma,
  PrFlagOutcome,
  RepositoryStatus,
  ScanTrigger,
} from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';

import type { GithubConfig } from '../../config/github.config';
import { PrismaService } from '../../core/database/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../../core/jobs/jobs.types';
import { mentionsSynapse } from '../review/chat';
import { reviewBotEnabled } from '../review/review-llm.service';
import { ScansService } from '../scans/scans.service';

interface InstallationEvent {
  action: string;
  installation: { id: number };
}

interface PushEvent extends InstallationEvent {
  ref: string;
  deleted?: boolean;
  repository: { id: number; default_branch: string };
}

interface PullRequestEvent extends InstallationEvent {
  number: number;
  repository: { id: number };
  pull_request?: { merged?: boolean };
}

/** pull_request actions after which the PR bot refreshes its comment. */
const REVIEW_ACTIONS = new Set([
  'opened',
  'reopened',
  'synchronize',
  'ready_for_review',
]);

/** pull_request actions that change what we store about the PR. */
const PR_ACTIONS = new Set([
  'opened',
  'edited',
  'closed',
  'reopened',
  'synchronize',
  'ready_for_review',
]);

/** issue_comment / pull_request_review_comment: someone wrote in a PR. */
interface CommentEvent extends InstallationEvent {
  repository: { id: number };
  comment: {
    id: number;
    body?: string | null;
    user?: { type?: string } | null;
  };
  /** issue_comment: the issue; `pull_request` is set when it's a PR. */
  issue?: { number: number; pull_request?: unknown };
  /** pull_request_review_comment: the PR. */
  pull_request?: { number: number };
}

interface InstallationRepositoriesEvent extends InstallationEvent {
  repositories_added?: { id: number }[];
  repositories_removed?: { id: number }[];
}

export type WebhookResult = 'processed' | 'duplicate' | 'ignored';

@Injectable()
export class GithubWebhooksService {
  private readonly logger = new Logger(GithubWebhooksService.name);
  private readonly secret: string;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
    private readonly scans: ScansService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
  ) {
    this.secret =
      configService.getOrThrow<GithubConfig>('github').webhookSecret;
  }

  /**
   * GitHub signs the exact raw body: X-Hub-Signature-256 = "sha256=" + HMAC(secret, body).
   * Compared in constant time so the signature can't be guessed byte by byte.
   */
  verifySignature(
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): void {
    if (!this.secret || !rawBody || !signature?.startsWith('sha256=')) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
    const expected = Buffer.from(
      'sha256=' +
        createHmac('sha256', this.secret).update(rawBody).digest('hex'),
    );
    const received = Buffer.from(signature);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    ) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
  }

  /**
   * Idempotent: the delivery id is claimed first (primary key). A retry of the
   * same delivery hits the unique constraint and is skipped. If processing
   * fails, the claim is released so GitHub's retry can try again.
   */
  async handle(
    deliveryId: string,
    event: string,
    payload: Record<string, unknown>,
  ): Promise<WebhookResult> {
    const action = typeof payload.action === 'string' ? payload.action : null;

    try {
      await this.prisma.githubWebhookDelivery.create({
        data: { id: deliveryId, event, action },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 'duplicate';
      }
      throw error;
    }

    try {
      const handled = await this.dispatch(event, payload);
      await this.prisma.githubWebhookDelivery.update({
        where: { id: deliveryId },
        data: { processedAt: new Date() },
      });
      return handled ? 'processed' : 'ignored';
    } catch (error) {
      await this.prisma.githubWebhookDelivery.delete({
        where: { id: deliveryId },
      });
      throw error;
    }
  }

  private dispatch(
    event: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    switch (event) {
      case 'installation':
        return this.onInstallation(payload as unknown as InstallationEvent);
      case 'installation_repositories':
        return this.onInstallationRepositories(
          payload as unknown as InstallationRepositoriesEvent,
        );
      case 'push':
        return this.onPush(payload as unknown as PushEvent);
      case 'pull_request':
        return this.onPullRequest(payload as unknown as PullRequestEvent);
      case 'issue_comment':
        return this.onComment(payload as unknown as CommentEvent, 'issue');
      case 'pull_request_review_comment':
        return this.onComment(payload as unknown as CommentEvent, 'review');
      default:
        return Promise.resolve(false);
    }
  }

  private async onInstallation(event: InstallationEvent): Promise<boolean> {
    const installation = await this.findLinked(event.installation.id);
    if (!installation) return false;

    const transitions: Record<
      string,
      | {
          status: InstallationStatus;
          repos: RepositoryStatus;
          suspendedAt: Date | null;
        }
      | undefined
    > = {
      deleted: {
        status: InstallationStatus.DELETED,
        repos: RepositoryStatus.DISCONNECTED,
        suspendedAt: null,
      },
      suspend: {
        status: InstallationStatus.SUSPENDED,
        repos: RepositoryStatus.DISCONNECTED,
        suspendedAt: new Date(),
      },
      unsuspend: {
        status: InstallationStatus.ACTIVE,
        repos: RepositoryStatus.ACTIVE,
        suspendedAt: null,
      },
    };
    const next = transitions[event.action];
    if (!next) return false;

    await this.prisma.$transaction([
      this.prisma.githubInstallation.update({
        where: { id: installation.id },
        data: { status: next.status, suspendedAt: next.suspendedAt },
      }),
      this.prisma.repository.updateMany({
        where: {
          installationId: installation.id,
          status: { not: RepositoryStatus.ARCHIVED },
        },
        data: { status: next.repos },
      }),
    ]);
    this.logger.log(
      `Installation ${installation.installationId} ${event.action} → ${next.status}`,
    );
    return true;
  }

  private async onInstallationRepositories(
    event: InstallationRepositoriesEvent,
  ): Promise<boolean> {
    const installation = await this.findLinked(event.installation.id);
    if (!installation) return false;

    const removed = (event.repositories_removed ?? []).map((r) => String(r.id));
    const added = (event.repositories_added ?? []).map((r) => String(r.id));

    await this.prisma.$transaction([
      // Access revoked → keep history but mark disconnected
      this.prisma.repository.updateMany({
        where: {
          installationId: installation.id,
          githubRepoId: { in: removed },
        },
        data: { status: RepositoryStatus.DISCONNECTED },
      }),
      // Access granted again → previously connected repos come back
      this.prisma.repository.updateMany({
        where: {
          installationId: installation.id,
          githubRepoId: { in: added },
          status: RepositoryStatus.DISCONNECTED,
        },
        data: { status: RepositoryStatus.ACTIVE },
      }),
    ]);
    return true;
  }

  /** A push to the default branch rescans every workspace's copy of that repository. */
  private async onPush(event: PushEvent): Promise<boolean> {
    if (event.deleted) return false;
    if (event.ref !== `refs/heads/${event.repository.default_branch}`)
      return false;
    const repos = await this.findConnectedRepositories(event);
    for (const repo of repos) {
      await this.scans.request(repo.id, ScanTrigger.WEBHOOK);
    }
    return repos.length > 0;
  }

  /**
   * PR opened/edited/merged… → re-sync just that PR's history (and its
   * decisions). New code pushed → the PR bot refreshes its comment, once per
   * GitHub repository even if several workspaces connected it.
   */
  private async onPullRequest(event: PullRequestEvent): Promise<boolean> {
    if (!PR_ACTIONS.has(event.action)) return false;
    const repos = await this.findConnectedRepositories(event);
    for (const repo of repos) {
      await this.jobs.enqueue(
        'history-sync-pr',
        { repositoryId: repo.id, number: event.number },
        { singletonKey: `${repo.id}:${event.number}` },
      );
    }
    // Merged or closed: flags the bot raised and nobody acted on are settled
    // as ignored (acted-on tracking). No GitHub call, so no job.
    if (event.action === 'closed' && repos.length)
      await this.prisma.prFlag.updateMany({
        where: {
          repositoryId: { in: repos.map((r) => r.id) },
          number: event.number,
          outcome: PrFlagOutcome.OPEN,
        },
        data: {
          outcome: PrFlagOutcome.IGNORED,
          reason: event.pull_request?.merged ? 'merged' : 'closed',
          resolvedAt: new Date(),
        },
      });
    const reviewer = repos.find((r) => r.prBotEnabled);
    if (REVIEW_ACTIONS.has(event.action) && reviewer) {
      await this.jobs.enqueue(
        'pr-review',
        { repositoryId: reviewer.id, number: event.number },
        { singletonKey: `${reviewer.id}:${event.number}` },
      );
    }
    return repos.length > 0;
  }

  /**
   * `@synapse <question>` in a PR conversation or review thread: a
   * `pr-chat` job answers it (REVIEW_PR_BOT=1 only). Bots never trigger it.
   */
  private async onComment(
    event: CommentEvent,
    kind: 'issue' | 'review',
  ): Promise<boolean> {
    if (!reviewBotEnabled() || event.action !== 'created') return false;
    if (event.comment.user?.type === 'Bot') return false;
    if (!mentionsSynapse(event.comment.body)) return false;
    const number =
      kind === 'review'
        ? event.pull_request?.number
        : event.issue?.pull_request
          ? event.issue.number
          : undefined;
    if (!number) return false;
    const repos = await this.findConnectedRepositories(event);
    const reviewer = repos.find((r) => r.prBotEnabled);
    if (!reviewer) return false;
    await this.jobs.enqueue(
      'pr-chat',
      {
        repositoryId: reviewer.id,
        number,
        commentId: String(event.comment.id),
        kind,
      },
      { singletonKey: `chat:${reviewer.id}:${event.comment.id}` },
    );
    return true;
  }

  /** Active repositories connected through this installation (one per workspace). */
  private findConnectedRepositories(event: {
    installation: { id: number };
    repository: { id: number };
  }) {
    return this.prisma.repository.findMany({
      where: {
        githubRepoId: String(event.repository.id),
        status: RepositoryStatus.ACTIVE,
        installation: {
          installationId: String(event.installation.id),
          status: InstallationStatus.ACTIVE,
        },
      },
      select: { id: true, prBotEnabled: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  private findLinked(githubInstallationId: number) {
    return this.prisma.githubInstallation.findUnique({
      where: { installationId: String(githubInstallationId) },
    });
  }
}
