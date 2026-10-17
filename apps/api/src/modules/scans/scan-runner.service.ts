import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Prisma, ScanStatus } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../../core/jobs/jobs.types';
import {
  SCAN_STEPS,
  ScanError,
  type ScanContext,
  type ScanStep,
} from './pipeline/scan-context';
import { ScansService } from './scans.service';

/** A RUNNING scan older than this was cut off by a restart or crash. */
const STUCK_AFTER_MS = 30 * 60_000;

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
      // First successful scan: mine the GitHub history too (the "why").
      if (!repository.historySyncedAt) {
        await this.jobs.enqueue(
          'history-sync',
          { repositoryId: repository.id },
          { singletonKey: repository.id },
        );
      }
    } catch (error) {
      const message =
        error instanceof ScanError
          ? error.message
          : 'Scan failed unexpectedly. Try again, and contact us if it keeps failing.';
      this.logger.error(
        `scan ${scanId} failed: ${(error as Error).stack ?? String(error)}`,
      );
      await this.prisma.scan.update({
        where: { id: scanId },
        data: {
          status: ScanStatus.FAILED,
          finishedAt: new Date(),
          error: message.slice(0, 500),
          commitSha: context.commitSha ?? scan.commitSha,
        },
      });
    }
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
