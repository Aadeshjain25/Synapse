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
