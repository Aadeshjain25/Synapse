import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../src/core/jobs/jobs.types';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import { GithubApiService } from '../src/modules/github/github-api.service';
import { HistorySyncService } from '../src/modules/history/history-sync.service';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';

/**
 * The history miner against the real database, with GitHub's REST API
 * replaced by fixtures shaped like real responses.
 */
describe('History sync (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let token: string;
  let workspaceId: string;
  let repositoryId: string;
  const email = `history-${randomUUID().slice(0, 8)}@synapse.test`;

  const now = Date.now();
  const iso = (minutesAgo: number) =>
    new Date(now - minutesAgo * 60_000).toISOString();
  const pulls = [
    {
      number: 2,
      title: 'Revert "Retry webhooks"',
      body: 'Reverts acme/app#1\n\nRetries without an idempotency key charged twice.',
      state: 'closed',
      user: { login: 'arjun' },
      html_url: 'https://github.com/acme/app/pull/2',
      created_at: iso(30),
      updated_at: iso(10),
      closed_at: iso(10),
      merged_at: iso(10),
      merge_commit_sha: 'b'.repeat(40),
      head: { sha: 'c'.repeat(40) },
      base: { ref: 'main' },
    },
    {
      number: 1,
      title: 'feat: retry webhooks',
      body: '## Why\nStripe times out under load, so we retry instead of failing.\n\nFixes #7',
      state: 'closed',
      user: { login: 'riya' },
      html_url: 'https://github.com/acme/app/pull/1',
      created_at: iso(120),
      updated_at: iso(60),
      closed_at: iso(60),
      merged_at: iso(60),
      merge_commit_sha: 'd'.repeat(40),
      head: { sha: 'e'.repeat(40) },
      base: { ref: 'main' },
    },
  ];
  const routes: Record<string, unknown> = {
    // Default-branch commits: one direct commit, one merge (skipped).
    '/repos/acme/app/commits?sha=main&per_page=100&page=1': [
      {
        sha: '9'.repeat(40),
        author: { login: 'riya' },
        commit: {
          message: 'Refund moves the workspace back to Free',
          author: { name: 'Riya', date: iso(30) },
        },
        parents: [{ sha: '8'.repeat(40) }],
      },
      {
        sha: '7'.repeat(40),
        author: null,
        commit: { message: 'Merge branch x', author: null },
        parents: [{ sha: '1'.repeat(40) }, { sha: '2'.repeat(40) }],
      },
    ],
    [`/repos/acme/app/commits/${'9'.repeat(40)}`]: {
      sha: '9'.repeat(40),
      author: { login: 'riya' },
      commit: {
        message: 'Refund moves the workspace back to Free',
        author: null,
      },
      files: [{ filename: 'src/billing.ts' }, { filename: 'src/plans.ts' }],
    },
    '/repos/acme/app/pulls?state=all&sort=updated&direction=desc&per_page=100&page=1':
      pulls,
    '/repos/acme/app/pulls/1/files?per_page=100&page=1': [
      {
        filename: 'src/webhook.ts',
        status: 'modified',
        additions: 12,
        deletions: 2,
        patch: '@@ -10,4 +10,14 @@',
      },
    ],
    '/repos/acme/app/pulls/2/files?per_page=100&page=1': [
      {
        filename: 'src/webhook.ts',
        status: 'modified',
        additions: 2,
        deletions: 12,
        patch: '@@ -10,14 +10,4 @@',
      },
    ],
    '/repos/acme/app/pulls/1/comments?per_page=100&page=1': [
      {
        id: 501,
        path: 'src/webhook.ts',
        line: 12,
        original_line: 12,
        body: 'Use exponential backoff here, otherwise we hammer Stripe during an outage.',
        user: { login: 'arjun' },
        created_at: iso(100),
        html_url: 'https://github.com/acme/app/pull/1#discussion_r501',
      },
    ],
    '/repos/acme/app/pulls/2/comments?per_page=100&page=1': [],
    '/repos/acme/app/issues/1/comments?per_page=100&page=1': [
      { id: 900, body: 'LGTM', user: { login: 'arjun' }, created_at: iso(90) },
    ],
    '/repos/acme/app/issues/2/comments?per_page=100&page=1': [],
    '/repos/acme/app/pulls/1/commits?per_page=100&page=1': [
      {
        sha: 'f'.repeat(40),
        author: { login: 'riya' },
        commit: {
          message: 'feat: retry',
          author: { name: 'Riya', date: iso(110) },
        },
      },
    ],
    '/repos/acme/app/pulls/2/commits?per_page=100&page=1': [],
    '/repos/acme/app/issues/7': {
      number: 7,
      title: 'Webhooks fail under load',
      body: 'Orders fail when Stripe is slow.',
      state: 'closed',
      html_url: 'https://github.com/acme/app/issues/7',
    },
    '/repos/acme/app/pulls/1': pulls[1],
  };
  const calls: string[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    jest
      .spyOn(app.get(GithubApiService), 'getForInstallation')
      .mockImplementation((_installation: string, path: string) => {
        calls.push(path);
        if (!(path in routes))
          return Promise.reject(new Error(`unexpected ${path}`));
        return Promise.resolve(routes[path]);
      });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({ email, password: 'e2e-password-123', name: 'History' })
      .expect(201);
    token = (res.body as AuthResponseDto).accessToken;
    const list = await request(app.getHttpServer())
      .get('/api/v1/workspaces')
      .set({ Authorization: `Bearer ${token}` });
    workspaceId = (list.body as WorkspaceDto[])[0].id;

    const installation = await prisma.githubInstallation.create({
      data: {
        workspaceId,
        installationId: `${Date.now()}`,
        accountLogin: 'acme',
        accountType: 'Organization',
      },
    });
    const repo = await prisma.repository.create({
      data: {
        workspaceId,
        installationId: installation.id,
        githubRepoId: `${Date.now()}`,
        owner: 'acme',
        name: 'app',
        fullName: 'acme/app',
        defaultBranch: 'main',
        visibility: 'PRIVATE',
      },
    });
    repositoryId = repo.id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { email } });
    await app.close();
  });

  it('stores PRs, files, discussion, commits, issues and candidate decisions', async () => {
    const result = await app
      .get(HistorySyncService)
      .syncRepository(repositoryId);
    expect(result).toEqual({ pulls: 2, decisions: 3 });

    const pr1 = await prisma.pullRequest.findUniqueOrThrow({
      where: { repositoryId_number: { repositoryId, number: 1 } },
      include: {
        files: true,
        reviews: true,
        commits: true,
        issues: { include: { issue: true } },
      },
    });
    expect(pr1.state).toBe('MERGED');
    expect(pr1.files.map((f) => f.path)).toEqual(['src/webhook.ts']);
    expect(pr1.reviews).toHaveLength(2); // one line comment + one conversation comment
    expect(pr1.commits.map((c) => c.sha)).toEqual(['f'.repeat(40)]);
    expect(pr1.issues[0].issue.title).toBe('Webhooks fail under load');

    const pr2 = await prisma.pullRequest.findUniqueOrThrow({
      where: { repositoryId_number: { repositoryId, number: 2 } },
    });
    expect(pr2.revertsNumber).toBe(1);

    // Direct commits keep the files they changed (history search, co-change).
    const direct = await prisma.commitRef.findUniqueOrThrow({
      where: { repositoryId_sha: { repositoryId, sha: '9'.repeat(40) } },
    });
    expect(direct.paths).toEqual(['src/billing.ts', 'src/plans.ts']);
    expect(
      await prisma.commitRef.count({ where: { sha: '7'.repeat(40) } }),
    ).toBe(0);

    const decisions = await prisma.decision.findMany({
      where: { repositoryId },
      include: { links: true },
      orderBy: { source: 'asc' },
    });
    expect(decisions.map((d) => d.source).sort()).toEqual([
      'PULL_REQUEST',
      'REVERT',
      'REVIEW_COMMENT',
    ]);
    expect(decisions.every((d) => d.status === 'CANDIDATE')).toBe(true);
    const review = decisions.find((d) => d.source === 'REVIEW_COMMENT');
    expect(review?.links).toEqual([
      expect.objectContaining({
        path: 'src/webhook.ts',
        startLine: 12,
        endLine: 12,
      }),
    ]);
    const why = decisions.find((d) => d.source === 'PULL_REQUEST');
    expect(why?.rationale).toContain('Stripe times out under load');
    expect(why?.links[0]).toMatchObject({ startLine: 10, endLine: 23 });

    const repo = await prisma.repository.findUniqueOrThrow({
      where: { id: repositoryId },
    });
    expect(repo.historySyncedAt).not.toBeNull();
    expect(repo.historySyncError).toBeNull();
  });

  it('re-syncing a PR never duplicates rows or decisions', async () => {
    await app.get(HistorySyncService).syncPullRequest(repositoryId, 1);
    expect(await prisma.decision.count({ where: { repositoryId } })).toBe(3);
    expect(
      await prisma.pullRequestFile.count({ where: { repositoryId } }),
    ).toBe(2);
    expect(
      await prisma.reviewComment.count({
        where: { pullRequest: { repositoryId } },
      }),
    ).toBe(2);
  });

  it('a full re-sync refreshes candidate decisions but never confirmed ones', async () => {
    const [candidate, confirmed] = await prisma.decision.findMany({
      where: {
        repositoryId,
        source: { in: ['PULL_REQUEST', 'REVIEW_COMMENT'] },
      },
      orderBy: { source: 'asc' },
    });
    await prisma.decisionLink.deleteMany({
      where: { decisionId: candidate.id },
    });
    await prisma.decision.update({
      where: { id: confirmed.id },
      data: { status: 'CONFIRMED', summary: 'Edited by a human' },
    });

    await app.get(HistorySyncService).syncRepository(repositoryId, true);

    expect(
      await prisma.decisionLink.count({ where: { decisionId: candidate.id } }),
    ).toBe(1);
    const kept = await prisma.decision.findUniqueOrThrow({
      where: { id: confirmed.id },
    });
    expect(kept.summary).toBe('Edited by a human');
    expect(await prisma.decision.count({ where: { repositoryId } })).toBe(3);
  });

  it('the next sync is incremental: it stops at PRs older than the last sync', async () => {
    calls.length = 0;
    await prisma.repository.update({
      where: { id: repositoryId },
      data: { historySyncedAt: new Date(now) },
    });
    const result = await app
      .get(HistorySyncService)
      .syncRepository(repositoryId);
    expect(result?.pulls).toBe(0);
    // Just the PR list and the commit list: known commits aren't re-read.
    expect(calls).toHaveLength(2);
  });

  it('first sync: the PR bot reviews the newest open pull request', async () => {
    await prisma.pullRequest.create({
      data: {
        repositoryId,
        number: 9,
        title: 'Work in progress',
        state: 'OPEN',
        githubCreatedAt: new Date(),
      },
    });
    await prisma.repository.update({
      where: { id: repositoryId },
      data: { historySyncedAt: null },
    });
    const enqueue = jest.spyOn(app.get<JobQueue>(JOB_QUEUE), 'enqueue');
    await app.get(HistorySyncService).syncRepository(repositoryId);
    expect(enqueue).toHaveBeenCalledWith(
      'pr-review',
      { repositoryId, number: 9 },
      { singletonKey: `${repositoryId}:9` },
    );
    // Later syncs don't review again.
    enqueue.mockClear();
    await app.get(HistorySyncService).syncRepository(repositoryId);
    expect(enqueue).not.toHaveBeenCalledWith(
      'pr-review',
      expect.anything(),
      expect.anything(),
    );
    await prisma.pullRequest.deleteMany({ where: { repositoryId, number: 9 } });
  });

  it('one sync per repository: a live one is left alone, a dead one is taken over', async () => {
    const sync = app.get(HistorySyncService);
    const beatAt = async () =>
      (
        await prisma.repository.findUniqueOrThrow({
          where: { id: repositoryId },
        })
      ).historySyncBeatAt;
    const setBeat = (minutesAgo: number) =>
      prisma.repository.update({
        where: { id: repositoryId },
        data: { historySyncBeatAt: new Date(Date.now() - minutesAgo * 60_000) },
      });

    // Another process is syncing (fresh heartbeat): this one skips.
    await setBeat(0);
    calls.length = 0;
    await expect(sync.syncRepository(repositoryId)).resolves.toBeNull();
    expect(calls).toHaveLength(0);
    expect(await sync.recoverInterrupted(repositoryId)).toBe(0);

    // Its server died 10 minutes ago (a deploy): the sync runs here, and
    // unlocks when done.
    await setBeat(10);
    await expect(sync.syncRepository(repositoryId)).resolves.not.toBeNull();
    expect(calls.length).toBeGreaterThan(0);
    expect(await beatAt()).toBeNull();

    // Recovery finds the dropped sync and starts it again by itself.
    await setBeat(10);
    calls.length = 0;
    expect(await sync.recoverInterrupted(repositoryId)).toBe(1);
    for (let i = 0; i < 50 && (await beatAt()) !== null; i++)
      await new Promise((r) => setTimeout(r, 100));
    expect(await beatAt()).toBeNull();
    expect(calls.length).toBeGreaterThan(0);
  });

  it('GET history returns status and counts to members', async () => {
    const res = await request(app.getHttpServer())
      .get(
        `/api/v1/workspaces/${workspaceId}/repositories/${repositoryId}/history`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(res.body).toMatchObject({
      pullRequests: 2,
      decisions: { CANDIDATE: 2, CONFIRMED: 1 },
      historySyncError: null,
    });
  });

  it('POST history/sync is accepted (jobs are disabled in tests, so nothing is queued)', async () => {
    const res = await request(app.getHttpServer())
      .post(
        `/api/v1/workspaces/${workspaceId}/repositories/${repositoryId}/history/sync`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(202);
    expect(res.body).toEqual({ queued: false });
  });

  it('GET history/backtest says when there is not enough history', async () => {
    const res = await request(app.getHttpServer())
      .get(
        `/api/v1/workspaces/${workspaceId}/repositories/${repositoryId}/history/backtest`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'not-enough-history',
      needed: 20,
    });
  });

  it('GET history/backtest replays stored commits: flagged, caught, false alarms, missed', async () => {
    const repo = await prisma.repository.create({
      data: {
        workspaceId,
        githubRepoId: `bt-${Date.now()}`,
        owner: 'acme',
        name: 'backtest',
        fullName: 'acme/backtest',
        defaultBranch: 'main',
        visibility: 'PRIVATE',
      },
    });
    const day = 24 * 3600 * 1000;
    const at = (daysAgo: number) => new Date(now - daysAgo * day);
    const commit = (message: string, paths: string[], daysAgo: number) => ({
      repositoryId: repo.id,
      sha: randomUUID().replace(/-/g, '').padEnd(40, '0'),
      message,
      paths,
      committedAt: at(daysAgo),
    });
    await prisma.commitRef.createMany({
      data: [
        commit('fix crash in parser', ['src/hot.ts'], 260),
        commit('fix parser regression', ['src/hot.ts'], 250),
        commit('speed up parser', ['src/hot.ts'], 150), // flagged, then fixed
        commit('fix parser edge case', ['src/hot.ts'], 130), // flagged, no fix after
        commit('add export', ['src/cold.ts'], 145), // missed
        commit('fix export bug', ['src/cold.ts'], 120),
        ...Array.from({ length: 20 }, (_, i) =>
          commit(`add thing ${i}`, ['src/quiet.ts'], 110 - i),
        ),
      ],
    });
    const res = await request(app.getHttpServer())
      .get(
        `/api/v1/workspaces/${workspaceId}/repositories/${repo.id}/history/backtest`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'ready',
      scored: 24,
      flagged: 2,
      caught: 1,
      falseAlarms: 1,
      missed: 1,
    });
  });

  it('GET history/backtest is 404 for a repository outside the workspace', async () => {
    await request(app.getHttpServer())
      .get(
        `/api/v1/workspaces/${workspaceId}/repositories/${randomUUID()}/history/backtest`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(404);
  });
});
