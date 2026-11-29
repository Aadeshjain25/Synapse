import { INestApplication } from '@nestjs/common';
import type { Repository } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import {
  GithubApiError,
  GithubApiService,
} from '../src/modules/github/github-api.service';
import { PrReviewService } from '../src/modules/pr-bot/pr-review.service';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';
import { scanMiniRepo } from './utils/mini-repo';

const FORMAT_BODY = [
  '  const value = Math.round(amount * 100) / 100;',
  "  const parts = value.toFixed(2).split('.');",
  "  return currency + ' ' + parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',') + '.' + parts[1];",
];

/** The PR bot end to end: real code graph + history, GitHub mocked. */
describe('PR bot (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let bot: PrReviewService;
  let github: GithubApiService;
  let repository: Repository;
  let token: string;
  let workspaceId: string;
  const email = `prbot-${randomUUID().slice(0, 8)}@synapse.test`;

  const base: Record<string, string> = {
    'src/main.ts':
      "import { charge } from './payments/webhook';\nexport function main() {\n  charge();\n}",
    'src/payments/webhook.ts': [
      'export function charge() { return retry(); }',
      'function retry() { return 1; }',
      'export function formatAmount(amount: number, currency: string) {',
      ...FORMAT_BODY,
      '}',
    ].join('\n'),
    'src/payments/webhook.spec.ts':
      "import { charge } from './webhook';\nit('charges', () => charge());",
  };

  // What the PR looks like at its head commit.
  const head: Record<string, string> = {
    'src/payments/webhook.ts': base['src/payments/webhook.ts'].replace(
      'return retry(); }',
      'return retry() + 0; }',
    ),
    'src/util/money.ts': [
      'export function toMoney(n: number, cur: string) {',
      ...FORMAT_BODY.map((l) =>
        l.replace(/amount/g, 'n').replace(/currency/g, 'cur'),
      ),
      '}',
      'export async function syncAll(ids: string[]) {',
      '  for (const id of ids) {',
      "    await fetch('/sync/' + id);",
      '  }',
      '}',
    ].join('\n'),
  };

  let headSha = 'a'.repeat(40);
  /** Commit the mini repo is scanned at (scanMiniRepo's default). */
  const SCAN_SHA = 'c'.repeat(40);
  /** PR 8's head and its new charge() parameter (a later push makes it optional). */
  const pr8 = { head: 'f'.repeat(40), param: 'amount: number' };
  const comments: { id: number; body: string }[] = [];
  const writes: { path: string; method: string; body: string }[] = [];
  let failWrites: number | null = null;

  const pathFor = (p: string) => `/repos/acme/shop${p}`;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    bot = app.get(PrReviewService);
    github = app.get(GithubApiService);

    const signup = await request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({ email, password: 'e2e-password-123', name: 'Bot' })
      .expect(201);
    token = (signup.body as AuthResponseDto).accessToken;
    const list = await request(app.getHttpServer())
      .get('/api/v1/workspaces')
      .set({ Authorization: `Bearer ${token}` });
    workspaceId = (list.body as WorkspaceDto[])[0].id;

    const installation = await prisma.githubInstallation.create({
      data: {
        workspaceId,
        installationId: String(Date.now()),
        accountLogin: 'acme',
        accountType: 'Organization',
      },
    });
    repository = await prisma.repository.create({
      data: {
        workspaceId,
        installationId: installation.id,
        githubRepoId: randomUUID(),
        owner: 'acme',
        name: 'shop',
        fullName: 'acme/shop',
        defaultBranch: 'main',
        visibility: 'PRIVATE',
      },
    });
    await scanMiniRepo(app, repository, base);

    const pr = await prisma.pullRequest.create({
      data: {
        repositoryId: repository.id,
        number: 3,
        title: 'Retry charges once before failing',
        state: 'MERGED',
        authorLogin: 'riya',
        githubCreatedAt: new Date('2026-03-01'),
        mergedAt: new Date('2026-03-02'),
        htmlUrl: 'https://github.com/acme/shop/pull/3',
        files: {
          create: {
            repositoryId: repository.id,
            path: 'src/payments/webhook.ts',
            status: 'modified',
          },
        },
      },
    });
    await prisma.decision.create({
      data: {
        repositoryId: repository.id,
        pullRequestId: pr.id,
        source: 'PULL_REQUEST',
        status: 'CONFIRMED',
        summary: 'Retry charges once before failing',
        sourceUrl: pr.htmlUrl,
        links: {
          create: { path: 'src/payments/webhook.ts', startLine: 1, endLine: 2 },
        },
      },
    });

    jest
      .spyOn(github, 'getForInstallation')
      .mockImplementation((_installation: string, path: string) => {
        if (path === pathFor('/pulls/7'))
          return Promise.resolve({
            number: 7,
            state: 'open',
            draft: false,
            user: { login: 'arjun' },
            head: { sha: headSha },
          });
        if (path.startsWith(pathFor('/pulls/7/files')))
          return Promise.resolve([
            {
              filename: 'src/payments/webhook.ts',
              status: 'modified',
              additions: 1,
              deletions: 1,
              patch:
                '@@ -1,2 +1,2 @@\n-export function charge() { return retry(); }\n+export function charge() { return retry() + 0; }\n function retry() { return 1; }',
            },
            {
              filename: 'src/util/money.ts',
              status: 'added',
              additions: 10,
              deletions: 0,
              patch: '@@ -0,0 +1,10 @@\n+...',
            },
          ]);
        if (path === pathFor('/pulls/8'))
          return Promise.resolve({
            number: 8,
            state: 'open',
            draft: false,
            user: { login: 'arjun' },
            head: { sha: pr8.head },
          });
        // PR 8: charge() now needs an amount; main.ts still calls charge().
        if (path.startsWith(pathFor('/pulls/8/files')))
          return Promise.resolve([
            {
              filename: 'src/payments/webhook.ts',
              status: 'modified',
              additions: 1,
              deletions: 1,
              patch: `@@ -1,2 +1,2 @@\n-export function charge() { return retry(); }\n+export function charge(${pr8.param}) { return retry() + (amount ?? 0); }\n function retry() { return 1; }`,
            },
          ]);
        if (path.startsWith(pathFor('/compare/')))
          return Promise.resolve({
            files: [{ filename: 'src/payments/webhook.ts' }],
          });
        const contents = /\/contents\/(.+)\?ref=(\w+)/.exec(path);
        if (contents) {
          const file = decodeURIComponent(contents[1]);
          // The scanned commit serves the base files; a PR head its own.
          const text =
            contents[2] === SCAN_SHA || !(file in head)
              ? base[file]
              : head[file];
          if (text === undefined)
            return Promise.reject(new GithubApiError(404, 'no such file'));
          return Promise.resolve({
            encoding: 'base64',
            size: text.length,
            content: Buffer.from(text).toString('base64'),
          });
        }
        if (path.startsWith(pathFor('/issues/8/comments')))
          return Promise.resolve([]);
        if (path.startsWith(pathFor('/issues/7/comments')))
          return Promise.resolve(comments);
        return Promise.reject(new GithubApiError(404, `unexpected ${path}`));
      });
    jest
      .spyOn(github, 'writeForInstallation')
      .mockImplementation(
        (
          _installation: string,
          path: string,
          method: string,
          body: unknown,
        ) => {
          if (failWrites)
            return Promise.reject(new GithubApiError(failWrites, 'nope'));
          const text = (body as { body: string }).body;
          writes.push({ path, method, body: text });
          if (method === 'POST') {
            const comment = { id: 555, body: text };
            comments.push(comment);
            return Promise.resolve(comment);
          }
          return Promise.resolve({ id: 555, body: text });
        },
      );
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { email } });
    await app.close();
  });

  it('posts one comment with the why, blast radius, risk and what the PR adds', async () => {
    await expect(bot.review(repository.id, 7)).resolves.toBe('posted');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      path: pathFor('/issues/7/comments'),
      method: 'POST',
    });
    const body = writes[0].body;

    expect(body).toContain('<!-- synapse:pr-review -->');
    expect(body).toMatch(
      /\*\*Risk: .+\*\* · 2 files, \+11 −1 · 2 files depend on the changed code/,
    );
    expect(body).toContain('touches payments');
    // The why behind the touched lines (confirmed decision).
    expect(body).toContain(
      '`webhook.ts` L1–2: **Retry charges once before failing** ([#3](https://github.com/acme/shop/pull/3)) ✓',
    );
    // Blast radius: callers outside the PR.
    expect(body).toContain('`charge` is used by');
    expect(body).toContain('`main.ts`:3');
    // What the PR introduces.
    expect(body).toContain(
      '`toMoney` (money.ts:1) looks identical to existing `formatAmount` in `webhook.ts:3`: reuse it?',
    );
    expect(body).toContain(
      '`fetch()` runs once per item inside a loop in `syncAll` (money.ts:8)',
    );
    expect(body).toContain(
      '`syncAll` (money.ts:6) is new and exported, but nothing uses it yet',
    );
    // Existing cleanup in a touched file, tests to run, who knows it.
    expect(body).toContain('`webhook.ts` already has 1 unused export');
    expect(body).toContain('`src/payments/webhook.spec.ts`');
    expect(body).toContain('**riya** (1 PR) · no blame, just context');
    expect(body).toContain(
      `/workspaces/${workspaceId}/repositories/${repository.id}`,
    );

    const stored = await prisma.prReview.findUniqueOrThrow({
      where: {
        repositoryId_number: { repositoryId: repository.id, number: 7 },
      },
    });
    expect(stored).toMatchObject({ commentId: '555', headSha });
  });

  it('skips a re-delivery for the same commit, edits the same comment on a new push', async () => {
    await expect(bot.review(repository.id, 7)).resolves.toBe('unchanged');
    expect(writes).toHaveLength(1);

    headSha = 'b'.repeat(40);
    await expect(bot.review(repository.id, 7)).resolves.toBe('updated');
    expect(writes[1]).toMatchObject({
      path: pathFor('/issues/comments/555'),
      method: 'PATCH',
    });
  });

  it('draws an X-ray when a new signature breaks a call outside the PR', async () => {
    await expect(bot.review(repository.id, 8)).resolves.toBe('posted');
    const body = writes.at(-1)!.body;
    expect(body).toContain('#### X-ray\n```mermaid\nflowchart LR');
    expect(body).toContain('charge<br/>webhook.ts · signature changed');
    expect(body).toContain(
      'main.ts:3<br/>passes 0 arguments, now takes 1"]:::broken',
    );
    expect(body).toContain('🔴 `main.ts:3` passes 0 arguments, now takes 1');
  });

  it('draws no X-ray when nothing outside the PR breaks', () => {
    // PR 7 only changed the body of charge().
    expect(writes[0].body).not.toContain('```mermaid');
  });

  it('keeps every flag it showed, and marks one acted on when a push fixes it', async () => {
    const flags = (number: number) =>
      prisma.prFlag.findMany({
        where: { repositoryId: repository.id, number },
        orderBy: { key: 'asc' },
      });
    // PR 7's comment showed what the PR adds and the cleanup nearby.
    expect((await flags(7)).map((f) => f.kind).sort()).toEqual([
      'duplicate',
      'existing_dead_code',
      'n_plus_one',
      'unused_export',
    ]);
    // PR 8, first head: the broken call, plus cleanup nearby in webhook.ts.
    expect(await flags(8)).toEqual([
      expect.objectContaining({
        kind: 'broken_call',
        key: 'broken_call:src/main.ts#charge',
        path: 'src/main.ts',
        line: 3,
        outcome: 'OPEN',
        raisedSha: 'f'.repeat(40),
      }),
      expect.objectContaining({
        kind: 'existing_dead_code',
        path: 'src/payments/webhook.ts',
        outcome: 'OPEN',
      }),
    ]);

    // The developer makes the new argument optional: main.ts fits again.
    pr8.head = '9'.repeat(40);
    pr8.param = 'amount?: number';
    await expect(bot.review(repository.id, 8)).resolves.toBe('updated');
    expect(writes.at(-1)!.body).not.toContain('```mermaid');
    expect(await flags(8)).toEqual([
      // Fixable: the bot stopped raising it.
      expect.objectContaining({
        kind: 'broken_call',
        outcome: 'ACTED',
        reason: 'gone',
        resolvedSha: '9'.repeat(40),
      }),
      // Look-again: still raised, but the push changed webhook.ts.
      expect.objectContaining({
        kind: 'existing_dead_code',
        outcome: 'ACTED',
        reason: 'touched',
      }),
    ]);
  });

  it('records a missing permission instead of retrying forever', async () => {
    await prisma.prReview.deleteMany({
      where: { repositoryId: repository.id },
    });
    comments.length = 0;
    failWrites = 403;
    headSha = 'e'.repeat(40);
    await expect(bot.review(repository.id, 7)).resolves.toBe('no-permission');
    failWrites = null;
  });

  it('on Free, reviews public repositories only', async () => {
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { plan: 'FREE', trialEndsAt: new Date(Date.now() - 1000) },
    });
    try {
      headSha = '1'.repeat(40);
      await expect(bot.review(repository.id, 7)).resolves.toBe('skipped');
      await prisma.repository.update({
        where: { id: repository.id },
        data: { visibility: 'PUBLIC' },
      });
      expect(['posted', 'updated']).toContain(
        await bot.review(repository.id, 7),
      );
    } finally {
      await prisma.repository.update({
        where: { id: repository.id },
        data: { visibility: 'PRIVATE' },
      });
      await prisma.workspace.update({
        where: { id: workspaceId },
        data: { trialEndsAt: new Date(Date.now() + 86_400_000) },
      });
    }
  });

  it('can be switched off per repository (ADMIN+)', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/workspaces/${workspaceId}/repositories/${repository.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ prBotEnabled: false })
      .expect(200);
    expect((res.body as { prBotEnabled: boolean }).prBotEnabled).toBe(false);
    headSha = 'd'.repeat(40);
    await expect(bot.review(repository.id, 7)).resolves.toBe('skipped');
  });
});
