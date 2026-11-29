import * as Sentry from '@sentry/nestjs';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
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
import { HEARTBEAT_MS, ScansService, wasRequeued } from './scans.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * While another process still runs a scan (a deploy: old and new instances
 * overlap), check again this often, so a scan the old instance drops is
 * picked up in minutes instead of at the next 30-minute sweep.
 */
const RECHECK_MS = 2 * 60_000;
/** A scan still RUNNING after this is stopped (the job itself expires at 20 min). */
const TOO_LONG_MS = 21 * 60_000;
// Every 30 min, not 5: Neon only scales to zero after ~5 idle minutes, so a
// 5-minute sweep kept the database awake around the clock.
const SWEEP_EVERY_MS = 30 * 60_000;

/** Successful scans whose graph is kept; older ones keep only their row + stats. */
export const KEEP_GRAPHS = 3;

/**
 * The worker: claims a QUEUED scan, runs the pipeline steps in order, and
 * records SUCCEEDED (with stats) or FAILED (with a readable error).
 * Failures are recorded, not retried; the user (or the next push) rescans.
 */
@Injectable()
export class ScanRunnerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private sweeper?: NodeJS.Timeout;
  private recheck?: NodeJS.Timeout;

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
    this.sweeper = setInterval(() => {
      this.sweep().catch((err: unknown) =>
        this.logger.warn(`Scan sweep failed: ${String(err)}`),
      );
    }, SWEEP_EVERY_MS);
    this.sweeper.unref();
  }

  onModuleDestroy(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    if (this.recheck) clearTimeout(this.recheck);
  }

  /** Runs one scan. Safe to call twice: only a QUEUED scan can be claimed. */
  async run(scanId: string): Promise<void> {
    // startedAt doubles as this run's ownership token: if the scan is
    // re-queued and claimed by another process, this run's writes stop.
    const claimedAt = new Date();
    const claimed = await this.prisma.scan.updateMany({
      where: { id: scanId, status: ScanStatus.QUEUED },
      data: { status: ScanStatus.RUNNING, startedAt: claimedAt, error: null },
    });
    if (claimed.count === 0) return;
    const mine = {
      id: scanId,
      status: ScanStatus.RUNNING,
      startedAt: claimedAt,
    };

    const scan = await this.prisma.scan.findUniqueOrThrow({
      where: { id: scanId },
      include: { repository: { include: { installation: true } } },
    });
    // Re-run after an interruption: clear what the dead run half-wrote.
    if (wasRequeued(scan.stats)) await this.purgeGraph([scanId]);
    const { repository, ...scanRow } = scan;
    const context: ScanContext = { scan: scanRow, repository, stats: {} };
    const started = Date.now();
    // Heartbeat: proves this process is alive (see recoverInterrupted).
    const beat = setInterval(() => {
      this.prisma.scan
        .updateMany({ where: mine, data: { updatedAt: new Date() } })
        .catch((err: unknown) =>
          this.logger.warn(`scan ${scanId}: heartbeat failed: ${String(err)}`),
        );
    }, HEARTBEAT_MS);
    beat.unref();

    try {
      for (const step of this.steps) {
        const stepStart = Date.now();
        await step.run(context);
        this.logger.log(
          `scan ${scanId} · ${step.name} done in ${Date.now() - stepStart} ms`,
        );
      }
      const finishedAt = new Date();
      const [done] = await this.prisma.$transaction([
        this.prisma.scan.updateMany({
          where: mine,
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
      if (done.count === 0) {
        // Another process took this scan over (or it was stopped): its
        // result stands, not this one.
        this.logger.warn(`scan ${scanId}: no longer ours, result dropped`);
        return;
      }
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
      const failed = await this.prisma.scan.updateMany({
        where: mine,
        data: {
          status: ScanStatus.FAILED,
          finishedAt: new Date(),
          error: message.slice(0, 500),
          commitSha: context.commitSha ?? scan.commitSha,
        },
      });
      // Taken over by another process: the graph rows are its now.
      if (failed.count === 0) return;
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
    } finally {
      clearInterval(beat);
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
   * After a restart: scans whose process died mid-run are queued again once
   * (see ScansService.recoverInterrupted), and QUEUED scans are handed to
   * the worker. Scans another process is still running (a deploy overlap)
   * are checked again every RECHECK_MS until they end, so one the old
   * instance drops on shutdown is picked up within minutes.
   */
  async recover(): Promise<void> {
    const { requeued, failed } = await this.scans.recoverInterrupted();
    const queued = await this.prisma.scan.findMany({
      where: { status: ScanStatus.QUEUED },
      select: { id: true },
      orderBy: { queuedAt: 'asc' },
      take: 100,
    });
    for (const { id } of queued) await this.scans.enqueue(id);
    if (requeued || failed || queued.length) {
      this.logger.log(
        `Recovered scans: ${requeued} re-queued after a restart, ${failed} failed, ${queued.length} queued`,
      );
    }
    await this.recheckWhileRunning();
  }

  /**
   * While scans are RUNNING (here or in another process), look for dropped
   * ones again in RECHECK_MS. Stops when none run, so an idle server leaves
   * the database alone.
   */
  async recheckWhileRunning(): Promise<void> {
    const running = await this.prisma.scan.count({
      where: { status: ScanStatus.RUNNING },
    });
    if (!running || this.recheck) return;
    this.recheck = setTimeout(() => {
      this.recheck = undefined;
      this.scans
        .recoverInterrupted()
        .then(({ requeued, failed }) => {
          if (requeued || failed)
            this.logger.log(
              `Recovered scans: ${requeued} re-queued after an interruption, ${failed} failed`,
            );
          return this.recheckWhileRunning();
        })
        .catch((err: unknown) =>
          this.logger.warn(`Scan recheck failed: ${String(err)}`),
        );
    }, RECHECK_MS);
    this.recheck.unref();
  }

  /** Stops scans that have been RUNNING far longer than any scan should. */
  async sweep(): Promise<number> {
    const { count } = await this.prisma.scan.updateMany({
      where: {
        status: ScanStatus.RUNNING,
        startedAt: { lt: new Date(Date.now() - TOO_LONG_MS) },
      },
      data: {
        status: ScanStatus.FAILED,
        finishedAt: new Date(),
        error: 'The scan took too long and was stopped. Try again.',
      },
    });
    if (count) this.logger.warn(`Stopped ${count} scan(s) that ran too long`);
    return count;
  }
}
