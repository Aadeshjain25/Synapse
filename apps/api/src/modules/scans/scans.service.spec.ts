import { NotFoundException } from '@nestjs/common';
import { RepositoryStatus, ScanStatus, ScanTrigger } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { ScansService } from './scans.service';

describe('ScansService', () => {
  const prisma = {
    repository: { findUnique: jest.fn(), findFirst: jest.fn() },
    scan: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const jobs = { enabled: true, enqueue: jest.fn(), process: jest.fn() };
  const service = new ScansService(prisma as unknown as PrismaService, jobs);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.scan.findMany.mockResolvedValue([]);
    prisma.scan.updateMany.mockResolvedValue({ count: 1 });
  });

  describe('recoverInterrupted', () => {
    it('re-queues a scan whose heartbeat stopped, once, and hands it to the worker', async () => {
      prisma.scan.findMany.mockResolvedValueOnce([
        { id: 'cut-1', stats: null },
      ]);

      await expect(service.recoverInterrupted()).resolves.toEqual({
        requeued: 1,
        failed: 0,
      });

      const [[find]] = prisma.scan.findMany.mock.calls as [
        [{ where: { status: string; updatedAt: { lt: Date } } }],
      ];
      expect(find.where.status).toBe(ScanStatus.RUNNING);
      // Stale = no heartbeat for 3 minutes, not "started 3 minutes ago".
      const age = Date.now() - find.where.updatedAt.lt.getTime();
      expect(age).toBeGreaterThanOrEqual(3 * 60_000 - 50);
      expect(age).toBeLessThan(3 * 60_000 + 1000);
      expect(prisma.scan.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          id: { in: ['cut-1'] },
          status: ScanStatus.RUNNING,
        }) as unknown,
        data: {
          status: ScanStatus.QUEUED,
          startedAt: null,
          stats: { requeued: true },
        },
      });
      expect(jobs.enqueue).toHaveBeenCalledWith(
        'scan-run',
        { scanId: 'cut-1' },
        { singletonKey: 'cut-1' },
      );
    });

    it('fails a scan interrupted a second time, so it cannot loop', async () => {
      prisma.scan.findMany.mockResolvedValueOnce([
        { id: 'cut-2', stats: { requeued: true } },
      ]);

      await expect(service.recoverInterrupted('r-1')).resolves.toEqual({
        requeued: 0,
        failed: 1,
      });

      expect(prisma.scan.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ repositoryId: 'r-1' }) as unknown,
        }),
      );
      expect(prisma.scan.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ScanStatus.FAILED,
          }) as unknown,
        }),
      );
      expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it('does nothing (one query) when no scan is stuck', async () => {
      await expect(service.recoverInterrupted()).resolves.toEqual({
        requeued: 0,
        failed: 0,
      });
      expect(prisma.scan.updateMany).not.toHaveBeenCalled();
    });

    it('a new scan request first frees a repository blocked by a dead scan', async () => {
      prisma.repository.findUnique.mockResolvedValue({
        id: 'r-1',
        defaultBranch: 'main',
        status: RepositoryStatus.ACTIVE,
      });
      prisma.scan.findMany.mockResolvedValueOnce([
        { id: 'cut-3', stats: null },
      ]);
      prisma.scan.findFirst.mockResolvedValue({
        id: 'cut-3',
        status: ScanStatus.QUEUED,
      });

      await service.request('r-1', ScanTrigger.MANUAL);

      expect(prisma.scan.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ScanStatus.QUEUED,
          }) as unknown,
        }),
      );
      expect(prisma.scan.create).not.toHaveBeenCalled();
    });
  });

  describe('request', () => {
    it('creates a QUEUED scan on the default branch and enqueues it once', async () => {
      prisma.repository.findUnique.mockResolvedValue({
        id: 'r-1',
        defaultBranch: 'main',
        status: RepositoryStatus.ACTIVE,
      });
      prisma.scan.findFirst.mockResolvedValue(null);
      prisma.scan.create.mockResolvedValue({ id: 's-1' });

      await service.request('r-1', ScanTrigger.MANUAL, 'u-1');

      expect(prisma.scan.create).toHaveBeenCalledWith({
        data: {
          repositoryId: 'r-1',
          branch: 'main',
          status: ScanStatus.QUEUED,
          trigger: ScanTrigger.MANUAL,
          requestedById: 'u-1',
        },
      });
      expect(jobs.enqueue).toHaveBeenCalledWith(
        'scan-run',
        { scanId: 's-1' },
        { singletonKey: 's-1' },
      );
    });

    it('returns the pending scan instead of stacking a new one', async () => {
      prisma.repository.findUnique.mockResolvedValue({
        id: 'r-1',
        status: RepositoryStatus.ACTIVE,
      });
      prisma.scan.findFirst.mockResolvedValue({
        id: 's-9',
        status: ScanStatus.RUNNING,
      });

      const scan = await service.request('r-1', ScanTrigger.WEBHOOK);

      expect(scan.id).toBe('s-9');
      expect(prisma.scan.create).not.toHaveBeenCalled();
      expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it('refuses repositories that are disconnected or archived', async () => {
      prisma.repository.findUnique.mockResolvedValue({
        id: 'r-1',
        status: RepositoryStatus.DISCONNECTED,
      });

      await expect(
        service.request('r-1', ScanTrigger.MANUAL),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('404s when the repository belongs to another workspace', async () => {
    prisma.repository.findFirst.mockResolvedValue(null);

    await expect(service.list('w-other', 'r-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.scan.findMany).not.toHaveBeenCalled();
  });

  it('only finds scans through the caller workspace', async () => {
    prisma.scan.findFirst.mockResolvedValue(null);

    await expect(service.findOne('w-1', 'r-1', 's-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.scan.findFirst).toHaveBeenCalledWith({
      where: {
        id: 's-1',
        repositoryId: 'r-1',
        repository: { workspaceId: 'w-1' },
      },
    });
  });
});
