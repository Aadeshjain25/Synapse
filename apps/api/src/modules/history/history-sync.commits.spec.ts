import type { PrismaService } from '../../core/database/prisma.service';
import type { JobQueue } from '../../core/jobs/jobs.types';
import type { GithubApiService } from '../github/github-api.service';
import { HISTORY_LIMITS, HistorySyncService } from './history-sync.service';

/** syncCommits: how far back it reads, where it stops, and resuming. */
describe('HistorySyncService.syncCommits', () => {
  const DAY = 24 * 3600 * 1000;
  const repo = {
    id: 'r1',
    owner: 'acme',
    name: 'app',
    defaultBranch: 'main',
    installation: { installationId: '42' },
  };
  const sha = (n: number) => String(n).padStart(40, '0');
  /** n commits, newest first, one per day (an hour inside each day, so none sits on the cut-off). */
  const listing = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      sha: sha(i),
      author: null,
      commit: {
        message: `change ${i}`,
        author: {
          name: 'A',
          date: new Date(Date.now() - i * DAY + 3600_000).toISOString(),
        },
      },
      parents: [{ sha: 'p' }],
    }));

  function setup(commits: ReturnType<typeof listing>, known: string[] = []) {
    const saved: string[][] = [];
    const prisma = {
      commitRef: {
        findMany: jest.fn(({ where }: { where: { sha: { in: string[] } } }) =>
          Promise.resolve(
            where.sha.in
              .filter((s) => known.includes(s))
              .map((s) => ({ sha: s })),
          ),
        ),
        upsert: jest.fn((args: { create: { sha: string } }) => args.create.sha),
      },
      $transaction: jest.fn((ops: string[]) => {
        saved.push(ops);
        return Promise.resolve(ops);
      }),
    };
    const github = {
      getForInstallation: jest.fn((_id: string, path: string) => {
        const page = /[?&]page=(\d+)/.exec(path);
        if (path.includes('/commits?') && page) {
          const p = Number(page[1]);
          return Promise.resolve(commits.slice((p - 1) * 100, p * 100));
        }
        return Promise.resolve({ files: [{ filename: 'src/a.ts' }] });
      }),
    };
    const service = new HistorySyncService(
      prisma as unknown as PrismaService,
      github as unknown as GithubApiService,
      { enabled: false } as unknown as JobQueue,
    );
    const run = () =>
      service.syncCommits(
        repo as unknown as Parameters<HistorySyncService['syncCommits']>[0],
        '42',
      );
    return { run, saved, github };
  }

  it('reads past 300 commits, up to a year back', async () => {
    const { run, saved } = setup(listing(500));
    await expect(run()).resolves.toBe(366); // days 0..365
    expect(saved.flat()).toHaveLength(366);
  });

  it('stops at the cap', async () => {
    const { run } = setup(
      Array.from({ length: 20 }, () => listing(100))
        .flat()
        .map((c, i) => ({
          ...c,
          sha: sha(i),
          commit: {
            ...c.commit,
            author: { name: 'A', date: new Date().toISOString() },
          },
        })),
    );
    await expect(run()).resolves.toBe(HISTORY_LIMITS.maxCommits);
  });

  it('saves oldest first, in batches, and stops at the first known commit', async () => {
    const { run, saved, github } = setup(listing(500), [sha(120)]);
    await expect(run()).resolves.toBe(120);
    expect(saved).toHaveLength(Math.ceil(120 / HISTORY_LIMITS.commitBatch));
    expect(saved[0][0]).toBe(sha(119)); // oldest new commit goes first
    expect(saved.at(-1)?.at(-1)).toBe(sha(0));
    // Pages 1 and 2 only: page 2 holds the known commit.
    const pages = github.getForInstallation.mock.calls.filter(([, p]) =>
      p.includes('/commits?'),
    );
    expect(pages).toHaveLength(2);
  });
});
