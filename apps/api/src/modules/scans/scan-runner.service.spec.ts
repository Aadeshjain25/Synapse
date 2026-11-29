import { ScanStatus } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import type { GithubApiService } from '../github/github-api.service';
import { ScanError, type ScanStep } from './pipeline/scan-context';
import { ScanRunnerService } from './scan-runner.service';
import { ScansService } from './scans.service';

describe('ScanRunnerService', () => {
  const prisma = {
    scan: {
      updateMany: jest.fn(),
      update: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    repository: { update: jest.fn() },
    finding: { deleteMany: jest.fn() },
    fileImport: { deleteMany: jest.fn() },
    symbolEdge: { deleteMany: jest.fn() },
    codeSymbol: { deleteMany: jest.fn() },
    sourceFile: { deleteMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const scans = {
    enqueue: jest.fn(),
    request: jest.fn(),
    recoverInterrupted: jest.fn(),
  };
  const jobs = { enabled: true, enqueue: jest.fn(), process: jest.fn() };
  const steps: ScanStep[] = [];
  const github = { getBranchHeadSha: jest.fn() };
  const runner = new ScanRunnerService(
    prisma as unknown as PrismaService,
    scans as unknown as ScansService,
    jobs,
    steps,
    github as unknown as GithubApiService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    steps.length = 0;
    prisma.scan.updateMany.mockResolvedValue({ count: 1 });
    prisma.scan.findUniqueOrThrow.mockResolvedValue({
      id: 's-1',
      commitSha: null,
      repository: { id: 'r-1', installation: null },
    });
    prisma.$transaction.mockResolvedValue([{ count: 1 }, {}]);
    prisma.scan.findMany.mockResolvedValue([]);
    prisma.scan.count.mockResolvedValue(0);
    scans.recoverInterrupted.mockResolvedValue({ requeued: 0, failed: 0 });
  });

  afterEach(() => runner.onModuleDestroy());

  /** The success/failure write: only while this run still owns the scan. */
  const ownedWrite = (status: ScanStatus) =>
    expect(prisma.scan.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 's-1',
          status: ScanStatus.RUNNING,
          startedAt: expect.any(Date) as unknown,
        }) as unknown,
        data: expect.objectContaining({ status }) as unknown,
      }),
    );

  it('does nothing when the scan was already claimed', async () => {
    prisma.scan.updateMany.mockResolvedValue({ count: 0 });
    const step = { name: 'x', run: jest.fn() };
    steps.push(step);

    await runner.run('s-1');

    expect(step.run).not.toHaveBeenCalled();
  });

  it('runs every step in order and records SUCCEEDED with stats', async () => {
    const order: string[] = [];
    steps.push(
      {
        name: 'fetch',
        run: (ctx) => {
          order.push('fetch');
          ctx.commitSha = 'a'.repeat(40);
          ctx.stats.files = 3;
          return Promise.resolve();
        },
      },
      {
        name: 'parse',
        run: (ctx) => {
          order.push('parse');
          ctx.stats.symbols = 7;
          return Promise.resolve();
        },
      },
    );

    await runner.run('s-1');

    expect(order).toEqual(['fetch', 'parse']);
    ownedWrite(ScanStatus.SUCCEEDED);
    expect(prisma.scan.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ScanStatus.SUCCEEDED,
          commitSha: 'a'.repeat(40),
          stats: expect.objectContaining({ files: 3, symbols: 7 }) as unknown,
        }) as unknown,
      }),
    );
  });

  it('scans again when the branch moved on during the scan', async () => {
    const repository = {
      id: 'r-1',
      owner: 'acme',
      name: 'shop',
      defaultBranch: 'main',
      installation: { installationId: '42' },
    };
    prisma.scan.findUniqueOrThrow.mockResolvedValue({
      id: 's-1',
      commitSha: null,
      repository,
    });
    steps.push({
      name: 'fetch',
      run: (ctx) => {
        ctx.commitSha = 'a'.repeat(40);
        return Promise.resolve();
      },
    });

    github.getBranchHeadSha.mockResolvedValue('b'.repeat(40));
    await runner.run('s-1');
    expect(github.getBranchHeadSha).toHaveBeenCalledWith(
      '42',
      'acme',
      'shop',
      'main',
    );
    expect(scans.request).toHaveBeenCalledWith('r-1', 'WEBHOOK');

    scans.request.mockClear();
    github.getBranchHeadSha.mockResolvedValue('a'.repeat(40));
    await runner.run('s-1');
    expect(scans.request).not.toHaveBeenCalled();

    github.getBranchHeadSha.mockRejectedValue(new Error('GitHub down'));
    await expect(runner.run('s-1')).resolves.toBeUndefined();
    expect(scans.request).not.toHaveBeenCalled();
  });

  it('queues the first history sync after a repository is scanned for the first time', async () => {
    await runner.run('s-1');
    expect(jobs.enqueue).toHaveBeenCalledWith(
      'history-sync',
      { repositoryId: 'r-1' },
      { singletonKey: 'r-1' },
    );

    jobs.enqueue.mockClear();
    prisma.scan.findUniqueOrThrow.mockResolvedValue({
      id: 's-1',
      commitSha: null,
      repository: {
        id: 'r-1',
        installation: null,
        historySyncedAt: new Date(),
      },
    });
    await runner.run('s-1');
    expect(jobs.enqueue).not.toHaveBeenCalled();
  });

  it('records FAILED with the ScanError message (shown to users)', async () => {
    steps.push({
      name: 'fetch',
      run: () => Promise.reject(new ScanError('Repository is too large.')),
    });

    await runner.run('s-1');

    ownedWrite(ScanStatus.FAILED);
    expect(prisma.scan.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ScanStatus.FAILED,
          error: 'Repository is too large.',
        }) as unknown,
      }),
    );
  });

  it('hides internal error details from users', async () => {
    steps.push({
      name: 'parse',
      run: () =>
        Promise.reject(new Error('connection string postgres://secret')),
    });

    await runner.run('s-1');

    const calls = prisma.scan.updateMany.mock.calls as [
      { data: { error?: string | null; status?: string } },
    ][];
    const failed = calls.find(([c]) => c.data.status === ScanStatus.FAILED);
    expect(failed?.[0].data.error).toBeDefined();
    expect(failed?.[0].data.error).not.toContain('secret');
  });

  it('drops its result when another process took the scan over', async () => {
    prisma.$transaction.mockResolvedValue([{ count: 0 }, {}]);

    await runner.run('s-1');

    expect(jobs.enqueue).not.toHaveBeenCalled();
    expect(prisma.sourceFile.deleteMany).not.toHaveBeenCalled();
  });

  it('a failing run that lost the scan leaves the new run its graph', async () => {
    steps.push({
      name: 'parse',
      run: () => Promise.reject(new ScanError('boom')),
    });
    prisma.scan.updateMany
      .mockResolvedValueOnce({ count: 1 }) // claim
      .mockResolvedValue({ count: 0 }); // the FAILED write: not ours anymore

    await runner.run('s-1');

    expect(prisma.codeSymbol.deleteMany).not.toHaveBeenCalled();
  });

  it('a re-queued scan first clears what the interrupted run half-wrote', async () => {
    prisma.scan.findUniqueOrThrow.mockResolvedValue({
      id: 's-1',
      commitSha: null,
      stats: { requeued: true },
      repository: { id: 'r-1', installation: null },
    });
    const step = {
      name: 'fetch',
      run: jest.fn(() => {
        expect(prisma.sourceFile.deleteMany).toHaveBeenCalledWith({
          where: { scanId: { in: ['s-1'] } },
        });
        return Promise.resolve();
      }),
    };
    steps.push(step);

    await runner.run('s-1');

    expect(step.run).toHaveBeenCalled();
  });

  it('beats while it runs, so a live scan is never taken for a dead one', async () => {
    jest.useFakeTimers();
    try {
      let finish!: () => void;
      steps.push({
        name: 'slow',
        run: () => new Promise<void>((resolve) => (finish = resolve)),
      });
      const running = runner.run('s-1');
      await jest.advanceTimersByTimeAsync(65_000);
      const beats = (
        prisma.scan.updateMany.mock.calls as [
          { data: Record<string, unknown> },
        ][]
      ).filter(([c]) => 'updatedAt' in c.data);
      expect(beats).toHaveLength(2);
      finish();
      await running;
      const after = prisma.scan.updateMany.mock.calls.length;
      await jest.advanceTimersByTimeAsync(65_000);
      expect(prisma.scan.updateMany.mock.calls.length).toBe(after);
    } finally {
      jest.useRealTimers();
    }
  });

  it('on restart, recovers interrupted scans and hands queued ones to the worker', async () => {
    scans.recoverInterrupted.mockResolvedValue({ requeued: 1, failed: 0 });
    prisma.scan.findMany.mockResolvedValueOnce([
      { id: 'cut-1' },
      { id: 'q-2' },
    ]);

    await runner.recover();

    expect(scans.recoverInterrupted).toHaveBeenCalledWith();
    expect(scans.enqueue).toHaveBeenCalledTimes(2);
  });

  it('while another instance still runs a scan, checks again in 2 minutes until none run', async () => {
    jest.useFakeTimers();
    try {
      prisma.scan.count.mockResolvedValueOnce(1).mockResolvedValue(0);
      await runner.recover();
      expect(scans.recoverInterrupted).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(2 * 60_000);
      expect(scans.recoverInterrupted).toHaveBeenCalledTimes(2);

      // Nothing runs any more: no further checks (the database can sleep).
      await jest.advanceTimersByTimeAsync(10 * 60_000);
      expect(scans.recoverInterrupted).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops scans that run far too long', async () => {
    prisma.scan.updateMany.mockResolvedValue({ count: 1 });

    await expect(runner.sweep()).resolves.toBe(1);

    expect(prisma.scan.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: ScanStatus.RUNNING,
        }) as unknown,
        data: expect.objectContaining({ status: ScanStatus.FAILED }) as unknown,
      }),
    );
  });

  it('registers no worker when jobs are disabled', async () => {
    const disabled = new ScanRunnerService(
      prisma as unknown as PrismaService,
      scans as unknown as ScansService,
      { ...jobs, enabled: false },
      steps,
      github as unknown as GithubApiService,
    );
    await disabled.onApplicationBootstrap();
    expect(jobs.process).not.toHaveBeenCalled();
  });

  it('keeps only the newest graphs after a successful scan', async () => {
    prisma.scan.findMany.mockResolvedValueOnce([
      { id: 'old-1' },
      { id: 'old-2' },
    ]);

    await runner.run('s-1');

    expect(prisma.scan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 3,
        where: expect.objectContaining({
          status: ScanStatus.SUCCEEDED,
        }) as unknown,
      }),
    );
    expect(prisma.sourceFile.deleteMany).toHaveBeenCalledWith({
      where: { scanId: { in: ['old-1', 'old-2'] } },
    });
  });

  it('purges the half-written graph of a failed scan', async () => {
    steps.push({
      name: 'parse',
      run: () => Promise.reject(new ScanError('boom')),
    });

    await runner.run('s-1');

    expect(prisma.codeSymbol.deleteMany).toHaveBeenCalledWith({
      where: { scanId: { in: ['s-1'] } },
    });
  });
});
