import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  RepositoryStatus,
  Scan,
  ScanStatus,
  ScanTrigger,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../../core/jobs/jobs.types';
import type { ScanDto } from './dto/scan.dto';

const PENDING: ScanStatus[] = [ScanStatus.QUEUED, ScanStatus.RUNNING];

/** A running scan touches its row this often (`updatedAt`), as a heartbeat. */
export const HEARTBEAT_MS = 30_000;
/**
 * A RUNNING scan whose heartbeat is older than this lost its process (a
 * deploy or crash). Several missed beats, so a busy event loop isn't
 * mistaken for a dead one.
 */
export const INTERRUPTED_AFTER_MS = 3 * 60_000;

/** Set on a scan that was re-queued once after an interruption, so it can't loop. */
export const wasRequeued = (stats: Prisma.JsonValue | null): boolean =>
  typeof stats === 'object' &&
  stats !== null &&
  !Array.isArray(stats) &&
  stats.requeued === true;

/**
 * Creating and reading scans. Every public method that takes a workspaceId
 * filters by it, so another workspace's repository behaves like a 404.
 */
@Injectable()
export class ScansService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
  ) {}

  /**
   * Queue a scan of the repository's default branch. If one is already queued
   * or running it is returned instead, so repeated clicks and webhook bursts
   * never stack up work.
   */
  async request(
    repositoryId: string,
    trigger: ScanTrigger,
    requestedById?: string,
  ): Promise<Scan> {
    const repository = await this.prisma.repository.findUnique({
      where: { id: repositoryId },
    });
    if (!repository || repository.status !== RepositoryStatus.ACTIVE) {
      throw new NotFoundException('Repository not found or not active.');
    }

    // A scan cut off by a restart must not block new ones forever.
    await this.recoverInterrupted(repositoryId);
    const pending = await this.prisma.scan.findFirst({
      where: { repositoryId, status: { in: PENDING } },
      orderBy: { createdAt: 'desc' },
    });
    if (pending) {
      if (pending.status === ScanStatus.QUEUED) await this.enqueue(pending.id);
      return pending;
    }

    const scan = await this.prisma.scan.create({
      data: {
        repositoryId,
        branch: repository.defaultBranch,
        status: ScanStatus.QUEUED,
        trigger,
        requestedById,
      },
    });
    await this.enqueue(scan.id);
    return scan;
  }

  /**
   * Scans whose process died mid-run (no heartbeat for INTERRUPTED_AFTER_MS):
   * re-queued and handed to the worker once; a second interruption marks
   * them FAILED, so a repository that crashes the server can't loop. Then
   * the next visit (or push) starts a fresh scan. All repositories when no
   * id is given.
   */
  async recoverInterrupted(
    repositoryId?: string,
  ): Promise<{ requeued: number; failed: number }> {
    const cut = await this.prisma.scan.findMany({
      where: {
        ...(repositoryId ? { repositoryId } : {}),
        status: ScanStatus.RUNNING,
        updatedAt: { lt: new Date(Date.now() - INTERRUPTED_AFTER_MS) },
      },
      select: { id: true, stats: true },
    });
    if (!cut.length) return { requeued: 0, failed: 0 };
    const again = cut.filter((s) => !wasRequeued(s.stats)).map((s) => s.id);
    const twice = cut.filter((s) => wasRequeued(s.stats)).map((s) => s.id);
    const stale = { lt: new Date(Date.now() - INTERRUPTED_AFTER_MS) };
    if (again.length) {
      await this.prisma.scan.updateMany({
        where: {
          id: { in: again },
          status: ScanStatus.RUNNING,
          updatedAt: stale,
        },
        data: {
          status: ScanStatus.QUEUED,
          startedAt: null,
          stats: { requeued: true },
        },
      });
      for (const id of again) await this.enqueue(id);
    }
    if (twice.length) {
      await this.prisma.scan.updateMany({
        where: {
          id: { in: twice },
          status: ScanStatus.RUNNING,
          updatedAt: stale,
        },
        data: {
          status: ScanStatus.FAILED,
          finishedAt: new Date(),
          error:
            'The scan was interrupted twice by a server restart. Run it again.',
        },
      });
    }
    return { requeued: again.length, failed: twice.length };
  }

  /** Hand an existing QUEUED scan to the worker (idempotent per scan). */
  async enqueue(scanId: string): Promise<void> {
    await this.jobs.enqueue('scan-run', { scanId }, { singletonKey: scanId });
  }

  async requestForWorkspace(
    workspaceId: string,
    repositoryId: string,
    userId: string,
  ): Promise<ScanDto> {
    await this.assertRepositoryInWorkspace(workspaceId, repositoryId);
    return toScanDto(
      await this.request(repositoryId, ScanTrigger.MANUAL, userId),
    );
  }

  async list(
    workspaceId: string,
    repositoryId: string,
    limit = 20,
  ): Promise<ScanDto[]> {
    await this.assertRepositoryInWorkspace(workspaceId, repositoryId);
    const scans = await this.prisma.scan.findMany({
      where: { repositoryId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 50),
    });
    return scans.map(toScanDto);
  }

  async findOne(
    workspaceId: string,
    repositoryId: string,
    scanId: string,
  ): Promise<ScanDto> {
    const scan = await this.prisma.scan.findFirst({
      where: { id: scanId, repositoryId, repository: { workspaceId } },
    });
    if (!scan) throw new NotFoundException('Scan not found.');
    return toScanDto(scan);
  }

  /** The newest successful scan: what Explore and findings read from. */
  latestSucceeded(repositoryId: string): Promise<Scan | null> {
    return this.prisma.scan.findFirst({
      where: { repositoryId, status: ScanStatus.SUCCEEDED },
      orderBy: { finishedAt: 'desc' },
    });
  }

  async assertRepositoryInWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<void> {
    const found = await this.prisma.repository.findFirst({
      where: { id: repositoryId, workspaceId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('Repository not found.');
  }
}

export function toScanDto(scan: Scan): ScanDto {
  return {
    id: scan.id,
    repositoryId: scan.repositoryId,
    status: scan.status,
    trigger: scan.trigger,
    branch: scan.branch,
    commitSha: scan.commitSha,
    stats: scan.stats as Prisma.JsonObject | null as Record<
      string,
      number
    > | null,
    error: scan.error,
    queuedAt: scan.queuedAt,
    startedAt: scan.startedAt,
    finishedAt: scan.finishedAt,
  };
}
