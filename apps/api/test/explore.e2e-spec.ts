import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import { GithubApiService } from '../src/modules/github/github-api.service';
import type {
  ExploreFileDto,
  ExploreOverviewDto,
  FileStoryDto,
  FindingDto,
  SourceDto,
} from '../src/modules/explore/explore.dto';
import { countLoc } from '../src/modules/scans/pipeline/archive';
import { CleanupStep } from '../src/modules/scans/pipeline/cleanup.step';
import { ParseGraphStep } from '../src/modules/scans/pipeline/parse-graph.step';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';

/** The Explore read API over a real scanned mini repository + history. */
describe('Explore (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const emails = {
    owner: `explore-${run}@synapse.test`,
    other: `explore-other-${run}@synapse.test`,
  };
  const users: Record<string, { token: string; ws: string }> = {};
  let repositoryId: string;

  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${users[who].token}` });
  const url = (who: string, suffix = '') =>
    `/api/v1/workspaces/${users[who].ws}/repositories/${repositoryId}/explore${suffix}`;

  const sources: Record<string, string> = {
    'src/main.ts': "import { charge } from './payments/webhook';\ncharge();",
    'src/payments/webhook.ts': [
      'export function charge() { return retry(); }',
      'function retry() { return 1; }',
      'function legacyHandler() { return 2; }',
    ].join('\n'),
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    for (const [who, email] of Object.entries(emails)) {
      const res = await http()
        .post('/api/v1/auth/signup')
        .send({ email, password: 'e2e-password-123', name: who })
        .expect(201);
      const token = (res.body as AuthResponseDto).accessToken;
      const list = await http()
        .get('/api/v1/workspaces')
        .set({ Authorization: `Bearer ${token}` });
      users[who] = { token, ws: (list.body as WorkspaceDto[])[0].id };
    }

    const repository = await prisma.repository.create({
      data: {
        workspaceId: users.owner.ws,
        githubRepoId: randomUUID(),
        owner: 'acme',
        name: 'shop',
        fullName: 'acme/shop',
        defaultBranch: 'main',
        visibility: 'PRIVATE',
      },
      include: { installation: true },
    });
    repositoryId = repository.id;
    const scan = await prisma.scan.create({
      data: { repositoryId, status: 'RUNNING', branch: 'main' },
    });
    const files = Object.entries(sources).map(([path, content]) => ({
      id: randomUUID(),
      path,
      language: 'typescript',
      content,
      loc: countLoc(content),
      sizeBytes: content.length,
      contentHash: '0'.repeat(64),
    }));
    await prisma.sourceFile.createMany({
      data: files.map((f) => ({
        id: f.id,
        scanId: scan.id,
        path: f.path,
        language: f.language,
        loc: f.loc,
        sizeBytes: f.sizeBytes,
        contentHash: f.contentHash,
      })),
    });
    const context = {
      scan,
      repository,
      stats: {},
      files,
      configs: new Map<string, string>(),
    };
    await app.get(ParseGraphStep).run(context);
    await app.get(CleanupStep).run(context);
    await prisma.scan.update({
      where: { id: scan.id },
      data: {
        status: 'SUCCEEDED',
        finishedAt: new Date(),
        stats: context.stats,
      },
    });

    // History: a merged PR that touched webhook.ts, with a decision on its lines.
    const pr = await prisma.pullRequest.create({
      data: {
        repositoryId,
        number: 188,
        title: 'Retry Stripe webhooks',
        state: 'MERGED',
        authorLogin: 'riya',
        githubCreatedAt: new Date('2026-03-01'),
        mergedAt: new Date('2026-03-02'),
        htmlUrl: 'https://github.com/acme/shop/pull/188',
        body: '## What\nAdds retries.\n\n## Why\nStripe times out under load, so we retry instead of failing.\n\n## Checklist\n- [x] Tests',
        files: {
          create: {
            repositoryId,
            path: 'src/payments/webhook.ts',
            status: 'modified',
            additions: 10,
          },
        },
      },
    });
    await prisma.decision.create({
      data: {
        repositoryId,
        pullRequestId: pr.id,
        source: 'PULL_REQUEST',
        summary: 'Retry Stripe webhooks',
        rationale:
          'Stripe times out under load, so we retry instead of failing the order.',
        sourceUrl: pr.htmlUrl,
        links: {
          create: { path: 'src/payments/webhook.ts', startLine: 1, endLine: 2 },
        },
      },
    });
  });

  afterAll(async () => {
    const all = await prisma.user.findMany({
      where: { email: { in: Object.values(emails) } },
      include: { memberships: true },
    });
    await prisma.workspace.deleteMany({
      where: {
        id: { in: all.flatMap((u) => u.memberships.map((m) => m.workspaceId)) },
      },
    });
    await prisma.user.deleteMany({
      where: { id: { in: all.map((u) => u.id) } },
    });
    await app.close();
  });

  it('overview: latest scan, finding counts and history counts', async () => {
    const res = await http().get(url('owner')).set(as('owner')).expect(200);
    const body = res.body as ExploreOverviewDto;
    expect(body.scan?.status).toBe('SUCCEEDED');
    expect(body.findings).toEqual({ DEAD_CODE: 1 });
    expect(body).toMatchObject({ pullRequests: 1, decisions: 1 });
    // All TypeScript: fully understood, so no language notice.
    expect(body.understoodShare).toBe(1);
    expect(body.languages[0]).toMatchObject({
      language: 'typescript',
      understood: true,
    });
  });

  it('files: every file with symbol and finding counts', async () => {
    const res = await http()
      .get(url('owner', '/files'))
      .set(as('owner'))
      .expect(200);
    expect(res.body as ExploreFileDto[]).toEqual([
      expect.objectContaining({ path: 'src/main.ts', symbols: 0, findings: 0 }),
      expect.objectContaining({
        path: 'src/payments/webhook.ts',
        symbols: 3,
        findings: 1,
      }),
    ]);
  });

  it("file: the file's story (why, who knows it, callers, imports, findings)", async () => {
    const res = await http()
      .get(url('owner', '/file'))
      .query({ path: 'src/payments/webhook.ts' })
      .set(as('owner'))
      .expect(200);
    const story = res.body as FileStoryDto;
    expect(story.decisions[0]).toMatchObject({
      summary: 'Retry Stripe webhooks',
      pullRequest: 188,
      startLine: 1,
      endLine: 2,
    });
    expect(story.owners).toEqual([{ login: 'riya', pullRequests: 1 }]);
    expect(story.pullRequests[0]).toMatchObject({
      number: 188,
      state: 'MERGED',
    });
    expect(story.importedBy).toEqual(['src/main.ts']);
    expect(story.symbols.find((s) => s.name === 'retry')).toMatchObject({
      usedBy: 1,
    });
    expect(story.findings.map((f) => f.symbol)).toEqual(['legacyHandler']);
  });

  it('source: file text at the scanned commit, read from GitHub (code receipts)', async () => {
    const installation = await prisma.githubInstallation.create({
      data: {
        workspaceId: users.owner.ws,
        installationId: `${Date.now()}`,
        accountLogin: 'acme',
        accountType: 'Organization',
      },
    });
    await prisma.repository.update({
      where: { id: repositoryId },
      data: { installationId: installation.id },
    });
    await prisma.scan.updateMany({
      where: { repositoryId },
      data: { commitSha: 'c'.repeat(40) },
    });
    const spy = jest
      .spyOn(app.get(GithubApiService), 'getForInstallation')
      .mockResolvedValue({
        encoding: 'base64',
        content: Buffer.from(sources['src/payments/webhook.ts']).toString(
          'base64',
        ),
      });

    const res = await http()
      .get(url('owner', '/source'))
      .query({ path: 'src/payments/webhook.ts' })
      .set(as('owner'))
      .expect(200);
    const body = res.body as SourceDto;
    expect(body.lines[1]).toBe('function retry() { return 1; }');
    expect(spy.mock.calls[0][1]).toBe(
      `/repos/acme/shop/contents/src/payments/webhook.ts?ref=${'c'.repeat(40)}`,
    );

    // second read is served from the cache
    await http()
      .get(url('owner', '/source'))
      .query({ path: 'src/payments/webhook.ts' })
      .set(as('owner'))
      .expect(200);
    expect(spy).toHaveBeenCalledTimes(1);
    // only files that are in the scan can be read
    await http()
      .get(url('owner', '/source'))
      .query({ path: '../../etc/passwd' })
      .set(as('owner'))
      .expect(404);
    spy.mockRestore();
  });

  it('file: unknown path → 404', async () => {
    await http()
      .get(url('owner', '/file'))
      .query({ path: 'nope.ts' })
      .set(as('owner'))
      .expect(404);
  });

  it('findings: filterable by type and confidence', async () => {
    const all = await http()
      .get(url('owner', '/findings'))
      .set(as('owner'))
      .expect(200);
    expect((all.body as FindingDto[])[0]).toMatchObject({
      type: 'DEAD_CODE',
      confidence: 'HIGH',
      path: 'src/payments/webhook.ts',
      symbol: 'legacyHandler',
      line: 3,
    });
    const none = await http()
      .get(url('owner', '/findings'))
      .query({ type: 'DUPLICATE' })
      .set(as('owner'))
      .expect(200);
    expect(none.body).toEqual([]);
    await http()
      .get(url('owner', '/findings'))
      .query({ type: 'NOPE' })
      .set(as('owner'))
      .expect(400);
  });

  it('another workspace gets 404 for everything', async () => {
    const other = `/api/v1/workspaces/${users.other.ws}/repositories/${repositoryId}/explore`;
    await http().get(other).set(as('other')).expect(404);
    await http().get(`${other}/files`).set(as('other')).expect(404);
    await http()
      .get(`${other}/file`)
      .query({ path: 'src/main.ts' })
      .set(as('other'))
      .expect(404);
    await http()
      .get(`${other}/source`)
      .query({ path: 'src/main.ts' })
      .set(as('other'))
      .expect(404);
  });
});
