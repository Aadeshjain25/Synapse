import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { InstallationStatus } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import {
  JOB_QUEUE,
  type JobPayloads,
  type JobQueue,
} from '../../core/jobs/jobs.types';
import { parseUnifiedDiff } from '../mcp/diff';
import { GithubApiService } from '../github/github-api.service';
import { PlansService } from '../plans/plans.service';
import {
  answerOf,
  chatPrompt,
  mentionsSynapse,
  pickFiles,
  questionOf,
} from './chat';
import { buildFileInput } from './context';
import { limitsFromEnv, modelsFromEnv } from './flags';
import { GithubReviewSource } from './github-source';
import { toUnifiedDiff, type GhFile } from './review-diff';
import { reviewBotEnabled, ReviewLlmService } from './review-llm.service';

interface GhComment {
  id: number;
  body?: string | null;
  user?: { login: string; type?: string } | null;
  path?: string;
  line?: number | null;
  diff_hunk?: string | null;
  in_reply_to_id?: number;
}

interface GhPull {
  title: string;
  body?: string | null;
  state: string;
  head: { sha: string };
  base: { sha: string };
}

const enc = encodeURIComponent;

export type ChatOutcome = 'answered' | 'skipped' | 'no-answer';

/**
 * `@synapse <question>` in a PR: answers in the same thread with one model
 * call over the same context the reviewer sees (changed functions, callers,
 * callee signatures, tests) for the files the question is about.
 */
@Injectable()
export class SynapseChatService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SynapseChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
    private readonly plans: PlansService,
    private readonly llms: ReviewLlmService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.jobs.enabled) return;
    await this.jobs.process(
      'pr-chat',
      (data) => this.answer(data).then(() => undefined),
      { retryLimit: 1, expireInSeconds: 3 * 60 },
    );
  }

  async answer(job: JobPayloads['pr-chat']): Promise<ChatOutcome> {
    if (!reviewBotEnabled()) return 'skipped';
    const repo = await this.prisma.repository.findUnique({
      where: { id: job.repositoryId },
      include: { installation: true },
    });
    if (
      !repo?.prBotEnabled ||
      !repo.installation ||
      repo.installation.status !== InstallationStatus.ACTIVE
    )
      return 'skipped';
    if (!(await this.plans.prBotAllowed(repo))) return 'skipped';
    const installationId = repo.installation.installationId;
    const base = `/repos/${enc(repo.owner)}/${enc(repo.name)}`;

    const comment = await this.github.getForInstallation<GhComment>(
      installationId,
      job.kind === 'review'
        ? `${base}/pulls/comments/${job.commentId}`
        : `${base}/issues/comments/${job.commentId}`,
    );
    // Bots (including Synapse itself) never start a conversation.
    if (comment.user?.type === 'Bot' || !mentionsSynapse(comment.body))
      return 'skipped';
    const question = questionOf(comment.body ?? '');
    if (question.length < 3) return 'skipped';

    const key = await this.llms.choose(repo);
    if (!key.ok) {
      await this.reply(
        installationId,
        base,
        job,
        `I can't answer here: ${key.reason}.`,
      );
      return 'no-answer';
    }
    if (
      key.tier === 'paid' &&
      !(await this.plans.useAiCheck(repo.workspaceId))
    ) {
      await this.reply(
        installationId,
        base,
        job,
        "I can't answer: this workspace's AI checks for the month are used up.",
      );
      return 'no-answer';
    }

    const pull = await this.github.getForInstallation<GhPull>(
      installationId,
      `${base}/pulls/${job.number}`,
    );
    const files = await this.github.getForInstallation<GhFile[]>(
      installationId,
      `${base}/pulls/${job.number}/files?per_page=100`,
    );
    const chosen = pickFiles(
      question,
      files.map((f) => ({
        filename: f.filename,
        changes: (f.additions ?? 0) + (f.deletions ?? 0),
      })),
      job.kind === 'review' ? (comment.path ?? null) : null,
    );
    const source = new GithubReviewSource(this.github, this.prisma, {
      repositoryId: repo.id,
      installationId,
      owner: repo.owner,
      name: repo.name,
      base: pull.base.sha,
      head: pull.head.sha,
      maxReads: 40,
    });
    const diffs = parseUnifiedDiff(
      toUnifiedDiff(files.filter((f) => chosen.includes(f.filename))),
    );
    const limits = limitsFromEnv();
    const inputs = await Promise.all(
      diffs.map((d) =>
        buildFileInput(source, d, {
          enabled: true,
          tokenBudget: Math.floor(limits.contextTokens / 2),
        }),
      ),
    );
    let text: string | null = null;
    try {
      const res = await key.llm.complete(
        modelsFromEnv().finder,
        chatPrompt({
          title: pull.title,
          body: pull.body,
          question,
          thread:
            job.kind === 'review' && comment.path
              ? {
                  path: comment.path,
                  line: comment.line ?? null,
                  diffHunk: comment.diff_hunk,
                }
              : null,
          files: inputs,
        }),
      );
      text = answerOf(res.json);
    } catch (error) {
      this.logger.warn(
        `@synapse on ${repo.fullName}#${job.number}: ${String(error)}`,
      );
    }
    if (!text) {
      await this.reply(
        installationId,
        base,
        job,
        "Sorry, I couldn't come up with an answer from this PR's code.",
      );
      return 'no-answer';
    }
    await this.reply(installationId, base, job, text);
    return 'answered';
  }

  private async reply(
    installationId: string,
    base: string,
    job: JobPayloads['pr-chat'],
    body: string,
  ): Promise<void> {
    if (job.kind === 'review') {
      await this.github.writeForInstallation(
        installationId,
        `${base}/pulls/${job.number}/comments/${job.commentId}/replies`,
        'POST',
        { body },
      );
    } else {
      await this.github.writeForInstallation(
        installationId,
        `${base}/issues/${job.number}/comments`,
        'POST',
        { body },
      );
    }
  }
}
