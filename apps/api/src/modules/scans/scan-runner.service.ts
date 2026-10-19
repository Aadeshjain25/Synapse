import * as Sentry from '@sentry/nestjs';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { Prisma, ScanStatus, ScanTrigger } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../../core/jobs/jobs.types';
import { GithubApiService } from '../github/github-api.service';
import {
  SCAN_STEPS,
  ScanError,
  type ScanContext,
  type ScanStep,
} from './pipeline/scan-context';
import { ScansService } from './scans.service';
import { NotificationsService } from '../notifications/notifications.service';

/** A RUNNING scan older than this was cut off by a restart or crash. */
const STUCK_AFTER_MS = 30 * 60_000;
/** Successful scans whose graph is kept; older ones keep only their row + stats. */
export const KEEP_GRAPHS = 3;

/**
 * The worker: claims a QUEUED scan, runs the pipeline steps in order, and
 * records SUCCEEDED (with stats) or FAILED (with a readable error).
 * Failures are recorded, not retried; the user (or the next push) rescans.
 */
@Injectable()
export class ScanRunnerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ScanRunnerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scans: ScansService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    @Inject(SCAN_STEPS) private readonly steps: ScanStep[],
    private readonly github: GithubApiService,
    @Optional() private readonly notify?: NotificationsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.jobs.enabled) return;
    await this.jobs.process('scan-run', ({ scanId }) => this.run(scanId), {
      retryLimit: 0,
      expireInSeconds: 20 * 60,
    });
    await this.recover();
  }

  /** Runs one scan. Safe to call twice: only a QUEUED scan can be claimed. */
  async run(scanId: string): Promise<void> {
    const claimed = await this.prisma.scan.updateMany({
      where: { id: scanId, status: ScanStatus.QUEUED },
      data: { status: ScanStatus.RUNNING, startedAt: new Date(), error: null },
    });
    if (claimed.count === 0) return;

    const scan = await this.prisma.scan.findUniqueOrThrow({
      where: { id: scanId },
      include: { repository: { include: { installation: true } } },
    });
    const { repository, ...scanRow } = scan;
    const context: ScanContext = { scan: scanRow, repository, stats: {} };
    const started = Date.now();

    try {
      for (const step of this.steps) {
        const stepStart = Date.now();
        await step.run(context);
        this.logger.log(
          `scan ${scanId} · ${step.name} done in ${Date.now() - stepStart} ms`,
        );
      }
      const finishedAt = new Date();
      await this.prisma.$transaction([
        this.prisma.scan.update({
          where: { id: scanId },
          data: {
            status: ScanStatus.SUCCEEDED,
            finishedAt,
            commitSha: context.commitSha ?? scan.commitSha,
            stats: {
              ...context.stats,
              durationMs: Date.now() - started,
            } satisfies Prisma.InputJsonObject,
          },
        }),
        this.prisma.repository.update({
          where: { id: repository.id },
          data: { lastScannedAt: finishedAt },
        }),
      ]);
      this.logger.log(`scan ${scanId} succeeded in ${Date.now() - started} ms`);
      // First successful scan of this repository: tell whoever asked for it.
      if (!repository.lastScannedAt) {
        void this.notify?.scanFinished(
          repository.id,
          { ok: true },
          scan.requestedById,
        );
      }
      // First successful scan: mine the GitHub history too (the "why").
      if (!repository.historySyncedAt) {
        await this.jobs.enqueue(
          'history-sync',
          { repositoryId: repository.id },
          { singletonKey: repository.id },
        );
      }
      await this.pruneOldGraphs(repository.id);
      await this.catchUp(scan.repository, context.commitSha ?? scan.commitSha);
    } catch (error) {
      const message =
        error instanceof ScanError
          ? error.message
          : 'Scan failed unexpectedly. Try again, and contact us if it keeps failing.';
      this.logger.error(
        `scan ${scanId} failed: ${(error as Error).stack ?? String(error)}`,
      );
      if (!(error instanceof ScanError)) Sentry.captureException(error);
      await this.prisma.scan.update({
        where: { id: scanId },
        data: {
          status: ScanStatus.FAILED,
          finishedAt: new Date(),
          error: message.slice(0, 500),
          commitSha: context.commitSha ?? scan.commitSha,
        },
      });
      // A repository that never scanned: explain why, by email.
      if (!repository.lastScannedAt) {
        void this.notify?.scanFinished(
          repository.id,
          { ok: false, reason: message },
          scan.requestedById,
        );
      }
      // Don't leave a half-written graph behind.
      await this.purgeGraph([scanId]).catch((purgeError: unknown) =>
        this.logger.warn(`scan ${scanId}: purge failed: ${String(purgeError)}`),
      );
    }
  }

  /**
   * Pushes that land while a scan runs are folded into it (one scan at a
   * time per repository). If the branch moved on meanwhile, scan again so
   * answers catch up with the latest push instead of waiting for the next.
   */
  private async catchUp(
    repository: {
      id: string;
      owner: string;
      name: string;
      defaultBranch: string;
      installation: { installationId: string } | null;
    },
    scanned: string | null,
  ): Promise<void> {
    if (!repository.installation || !scanned) return;
    try {
      const head = await this.github.getBranchHeadSha(
        repository.installation.installationId,
        repository.owner,
        repository.name,
        repository.defaultBranch,
      );
      if (head !== scanned) {
        this.logger.log(
          `repo ${repository.id}: ${repository.defaultBranch} moved to ${head.slice(0, 7)} during the scan; scanning again`,
        );
        await this.scans.request(repository.id, ScanTrigger.WEBHOOK);
      }
    } catch (error) {
      this.logger.warn(
        `repo ${repository.id}: catch-up check failed: ${String(error)}`,
      );
    }
  }

  /** Keeps the graph of the newest KEEP_GRAPHS successful scans only. */
  async pruneOldGraphs(repositoryId: string): Promise<void> {
    const old = await this.prisma.scan.findMany({
      where: { repositoryId, status: ScanStatus.SUCCEEDED },
      orderBy: { finishedAt: 'desc' },
      skip: KEEP_GRAPHS,
      select: { id: true },
    });
    if (old.length) await this.purgeGraph(old.map((s) => s.id));
  }

  /** Deletes the graph rows of these scans (the scan rows and stats stay). */
  async purgeGraph(scanIds: string[]): Promise<void> {
    const where = { scanId: { in: scanIds } };
    await this.prisma.$transaction([
      this.prisma.finding.deleteMany({ where }),
      this.prisma.fileImport.deleteMany({ where }),
      this.prisma.symbolEdge.deleteMany({ where }),
      this.prisma.codeSymbol.deleteMany({ where }),
      this.prisma.sourceFile.deleteMany({ where }),
    ]);
  }

  /**
   * After a restart: scans cut off mid-run are marked FAILED, and QUEUED scans
   * (including ones created before the queue existed) are handed to the worker.
   */
  async recover(): Promise<void> {
    const stuck = await this.prisma.scan.updateMany({
      where: {
        status: ScanStatus.RUNNING,
        startedAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) },
      },
      data: {
        status: ScanStatus.FAILED,
        finishedAt: new Date(),
        error: 'Interrupted by a server restart. Run the scan again.',
      },
    });
    const queued = await this.prisma.scan.findMany({
      where: { status: ScanStatus.QUEUED },
      select: { id: true },
      orderBy: { queuedAt: 'asc' },
      take: 100,
    });
    for (const { id } of queued) await this.scans.enqueue(id);
    if (stuck.count || queued.length) {
      this.logger.log(
        `Recovered scans: ${stuck.count} marked failed, ${queued.length} re-queued`,
      );
    }
  }
}
