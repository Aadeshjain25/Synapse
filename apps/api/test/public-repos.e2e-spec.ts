import { INestApplication } from '@nestjs/common';
import { ScanStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import { PUBLIC_WORKSPACE_SLUG } from '../src/modules/public-repos/public-repos.service';
import type { PublicRepoStateDto } from '../src/modules/public-repos/public-repos.dto';
import { createTestApp } from './utils/create-test-app';

/**
 * Public repo pages against the real database, with GitHub stubbed. Jobs are
 * disabled in tests, so scans stay QUEUED until a test marks them done.
 */
describe('Public repo pages (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fetchMock: jest.SpyInstance;
  const previousToken = process.env.GITHUB_PUBLIC_TOKEN;

  const http = () => request(app.getHttpServer());
  const url = (repo: string, rest = '') =>
    `/api/v1/public/github/${repo}${rest}`;
  const ghRepo = (id: number, fullName: string, extra = {}) => ({
    id,
    name: fullName.split('/')[1],
    full_name: fullName,
    owner: { login: fullName.split('/')[0] },
    private: false,
    default_branch: 'main',
    description: 'A test repository',
    html_url: `https://github.com/${fullName}`,
    archived: false,
    size: 1200,
    ...extra,
  });
  const reply = (body: unknown, status = 200) =>
    Promise.resolve({
      ok: status < 300,
      status,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(JSON.stringify(body)),
      headers: new Headers(),
    } as Response);

  beforeAll(async () => {
    process.env.GITHUB_PUBLIC_TOKEN = 'github_pat_e2e_public';
    app = await createTestApp();
    prisma = app.get(PrismaService);
    await cleanup();
  });

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation((input) => {
      const target = input instanceof Request ? input.url : input.toString();
      if (target.endsWith('/repos/e2e-org/open-lib'))
        return reply(ghRepo(990001, 'e2e-org/open-lib'));
      if (target.endsWith('/repos/e2e-org/secret'))
        return reply(ghRepo(990002, 'e2e-org/secret', { private: true }));
      if (target.endsWith('/repos/e2e-org/huge'))
        return reply(ghRepo(990003, 'e2e-org/huge', { size: 900_000 }));
      return reply({ message: 'Not Found' }, 404);
    });
  });
  afterEach(() => fetchMock?.mockRestore());

  async function cleanup() {
    await prisma.workspace.deleteMany({
      where: { slug: PUBLIC_WORKSPACE_SLUG },
    });
  }

  afterAll(async () => {
    await cleanup();
    process.env.GITHUB_PUBLIC_TOKEN = previousToken;
    await app.close();
  });

  it('opens a public repository without signing in and queues one scan', async () => {
    const first = await http().post(url('e2e-org/open-lib')).expect(200);
    expect(first.body as PublicRepoStateDto).toMatchObject({
      fullName: 'e2e-org/open-lib',
      status: 'queued',
    });
    // A second visitor shares the same repository and scan.
    await http().post(url('E2E-org/Open-Lib')).expect(200);

    const repos = await prisma.repository.findMany({
      where: { workspace: { slug: PUBLIC_WORKSPACE_SLUG } },
      include: { scans: true, installation: true },
    });
    expect(repos).toHaveLength(1);
    expect(repos[0].prBotEnabled).toBe(false);
    expect(repos[0].installation?.installationId).toBe('public');
    expect(repos[0].scans).toHaveLength(1);
  });

  it('a scan whose server died mid-run (a deploy) is picked up again, not stuck', async () => {
    const repo = await prisma.repository.findFirstOrThrow({
      where: { workspace: { slug: PUBLIC_WORKSPACE_SLUG } },
      include: { scans: true },
    });
    const [scan] = repo.scans;
    // The old instance claimed it, then stopped beating 10 minutes ago.
    const dieMidRun = () =>
      prisma.$executeRaw`UPDATE "scans" SET "status" = 'RUNNING',
        "started_at" = now() - interval '12 minutes',
        "updated_at" = now() - interval '10 minutes' WHERE "id" = ${scan.id}::uuid`;
    try {
      await dieMidRun();
      const polled = await http().get(url('e2e-org/open-lib')).expect(200);
      expect((polled.body as PublicRepoStateDto).status).toBe('queued');
      const again = await prisma.scan.findUniqueOrThrow({
        where: { id: scan.id },
      });
      expect(again).toMatchObject({
        status: ScanStatus.QUEUED,
        startedAt: null,
        stats: { requeued: true },
      });

      // Cut off a second time: failed with a reason, and opening the page
      // again starts a fresh scan.
      await dieMidRun();
      const failed = await http().get(url('e2e-org/open-lib')).expect(200);
      expect(failed.body as PublicRepoStateDto).toMatchObject({
        status: 'failed',
        error: expect.stringContaining('interrupted') as unknown,
      });
      const reopened = await http().post(url('e2e-org/open-lib')).expect(200);
      expect((reopened.body as PublicRepoStateDto).status).toBe('queued');
      expect(
        await prisma.scan.count({
          where: { repositoryId: repo.id, status: ScanStatus.QUEUED },
        }),
      ).toBe(1);

      // A live scan (fresh heartbeat) is left alone, however long it runs.
      await prisma.$executeRaw`UPDATE "scans" SET "status" = 'RUNNING',
        "started_at" = now() - interval '12 minutes', "updated_at" = now()
        WHERE "repository_id" = ${repo.id}::uuid AND "status" = 'QUEUED'`;
      const live = await http().get(url('e2e-org/open-lib')).expect(200);
      expect((live.body as PublicRepoStateDto).status).toBe('running');
    } finally {
      // Back to one queued scan for the tests below.
      await prisma.scan.deleteMany({
        where: { repositoryId: repo.id, id: { not: scan.id } },
      });
      await prisma.scan.update({
        where: { id: scan.id },
        data: {
          status: ScanStatus.QUEUED,
          startedAt: null,
          finishedAt: null,
          error: null,
          stats: undefined,
        },
      });
    }
  });

  it('refuses private, missing, huge or malformed repositories', async () => {
    await http().post(url('e2e-org/secret')).expect(404);
    await http().post(url('e2e-org/nope')).expect(404);
    await http().post(url('e2e-org/huge')).expect(400);
    await http().post(url('e2e-org/bad%20name')).expect(400);
    await http().get(url('e2e-org/never-opened')).expect(404);
  });

  it('reports ready once a scan succeeded, and serves the explore views', async () => {
    const repo = await prisma.repository.findFirstOrThrow({
      where: { workspace: { slug: PUBLIC_WORKSPACE_SLUG } },
    });
    await prisma.scan.updateMany({
      where: { repositoryId: repo.id },
      data: {
        status: ScanStatus.SUCCEEDED,
        finishedAt: new Date(),
        commitSha: 'a'.repeat(40),
      },
    });
    const state = await http().get(url('e2e-org/open-lib')).expect(200);
    // Code results show before PR history is read.
    expect(state.body as PublicRepoStateDto).toMatchObject({
      status: 'ready',
      historyReady: false,
    });

    await http().get(url('e2e-org/open-lib', '/overview')).expect(200);
    await http().get(url('e2e-org/open-lib', '/files')).expect(200);
    await http().get(url('e2e-org/open-lib', '/findings')).expect(200);
    const map = await http().get(url('e2e-org/open-lib', '/map')).expect(200);
    expect((map.body as { markdown: string }).markdown).toContain(
      'e2e-org/open-lib',
    );
    await http().get(url('e2e-org/open-lib', '/ask?q=x')).expect(400);
    // No GEMINI_API_KEY in tests: an engine-only answer that says so.
    const visitor = '0b6f3c1e-7a2d-4f5e-9c8b-1a2b3c4d5e6f';
    const ask = await http()
      .get(url('e2e-org/open-lib', '/ask?q=Where is routing handled'))
      .set({ 'x-synapse-visitor': visitor, 'x-synapse-ref': 'linkedin' })
      .expect(200);
    expect(ask.body).toMatchObject({ ai: { status: 'off', picks: [] } });

    // Anonymous analytics: the question is saved with a random browser id,
    // and 👍/👎 can be sent for it.
    const eventId = (ask.body as { eventId: string }).eventId;
    expect(eventId).toBeTruthy();
    await http()
      .post(url('e2e-org/open-lib', '/feedback'))
      .send({ eventId, vote: 1 })
      .expect(204);
    await http()
      .post(url('e2e-org/open-lib', '/feedback'))
      .send({ eventId, vote: 2 })
      .expect(400);
    const saved = await prisma.publicEvent.findUniqueOrThrow({
      where: { id: eventId },
    });
    expect(saved).toMatchObject({
      kind: 'ask',
      repo: 'e2e-org/open-lib',
      question: 'Where is routing handled',
      aiStatus: 'off',
      visitor,
      referrer: 'linkedin',
      vote: 1,
    });

    const recent = await http().get('/api/v1/public/github/recent').expect(200);
    expect(recent.body).toEqual([
      expect.objectContaining({ fullName: 'e2e-org/open-lib' }),
    ]);
  });

  it('only rescans a ready repository after a day', async () => {
    await http().post(url('e2e-org/open-lib')).expect(200);
    const repo = await prisma.repository.findFirstOrThrow({
      where: { workspace: { slug: PUBLIC_WORKSPACE_SLUG } },
      include: { scans: true },
    });
    expect(repo.scans).toHaveLength(1);

    await prisma.scan.updateMany({
      where: { repositoryId: repo.id },
      data: { finishedAt: new Date(Date.now() - 25 * 60 * 60_000) },
    });
    await http().post(url('e2e-org/open-lib')).expect(200);
    expect(await prisma.scan.count({ where: { repositoryId: repo.id } })).toBe(
      2,
    );
  });
});
