import type { PrismaService } from '../../core/database/prisma.service';
import type { JobQueue } from '../../core/jobs/jobs.types';
import {
  PUBLIC_INSTALLATION_ID,
  type GithubApiService,
} from '../github/github-api.service';
import { HistorySyncService, PUBLIC_HISTORY } from './history-sync.service';
import type { GhPull } from './github-history.types';

/** Public repo pages read the last 100 merged pull requests, a few at a time. */
describe('HistorySyncService on public repo pages', () => {
  const pull = (n: number, merged: boolean) =>
    ({
      number: n,
      title: `PR ${n}`,
      updated_at: new Date().toISOString(),
      merged_at: merged ? new Date().toISOString() : null,
    }) as unknown as GhPull;
  /** 400 closed PRs, newest first: every third one closed without merging. */
  const closed = Array.from({ length: 400 }, (_, i) =>
    pull(1000 - i, i % 3 !== 2),
  );

  function setup(installationId: string) {
    const listed: string[] = [];
    const prisma = {
      repository: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'r1',
          owner: 'hoppscotch',
          name: 'hoppscotch',
          fullName: 'hoppscotch/hoppscotch',
          historySyncedAt: null,
          prBotEnabled: false,
          installation: { installationId, status: 'ACTIVE' },
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const github = {
      getForInstallation: jest.fn((_id: string, path: string) => {
        listed.push(path);
        const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
        return Promise.resolve(closed.slice((page - 1) * 100, page * 100));
      }),
    };
    const service = new HistorySyncService(
      prisma as unknown as PrismaService,
      github as unknown as GithubApiService,
      { enabled: false } as unknown as JobQueue,
    );
    let inFlight = 0;
    let most = 0;
    const read: number[] = [];
    jest.spyOn(service, 'processPull').mockImplementation(async (_r, _i, p) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      read.push(p.number);
      inFlight--;
      return 0;
    });
    jest.spyOn(service, 'syncCommits').mockResolvedValue(0);
    return { service, listed, read, most: () => most, prisma };
  }

  it('reads only merged pull requests, stops at 100, and lists closed ones', async () => {
    const { service, listed, read, prisma } = setup(PUBLIC_INSTALLATION_ID);

    await expect(service.syncRepository('r1')).resolves.toEqual({
      pulls: PUBLIC_HISTORY.maxPulls,
      decisions: 0,
    });

    expect(read).toHaveLength(100);
    expect(
      read.every((n) => closed.find((p) => p.number === n)?.merged_at),
    ).toBe(true);
    // Newest first: the first 100 merged ones.
    expect(read).toEqual(
      closed
        .filter((p) => p.merged_at)
        .slice(0, 100)
        .map((p) => p.number),
    );
    expect(listed.every((p) => p.includes('state=closed'))).toBe(true);
    expect(listed.length).toBeLessThanOrEqual(PUBLIC_HISTORY.pullPages);
    // Unlocked at the end.
    expect(prisma.repository.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'r1', historySyncBeatAt: expect.any(Date) as unknown },
      data: { historySyncBeatAt: null },
    });
  });

  it('reads several pull requests at once, never more than 4', async () => {
    const { service, most } = setup(PUBLIC_INSTALLATION_ID);
    await service.syncRepository('r1');
    expect(most()).toBe(4);
  });

  it('connected repositories still read every state, up to 300', async () => {
    const { service, listed, read } = setup('12345');
    await service.syncRepository('r1');
    expect(read).toHaveLength(300);
    expect(listed[0]).toContain('state=all');
  });
});
