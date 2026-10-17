import { NotFoundException } from '@nestjs/common';
import { RepositoryStatus, ScanStatus, ScanTrigger } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import type { JobQueue } from '../../core/jobs/jobs.types';
import { ScansService } from './scans.service';

describe('ScansService', () => {
  const prisma = {
    repository: { findUnique: jest.fn(), findFirst: jest.fn() },
    scan: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
  };
  const jobs = { enabled: true, enqueue: jest.fn(), process: jest.fn() };
  const service = new ScansService(
    prisma as unknown as PrismaService,
    jobs as unknown as JobQueue,
  );

  beforeEach(() => jest.clearAllMocks());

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
