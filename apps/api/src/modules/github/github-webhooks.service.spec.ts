import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InstallationStatus, Prisma, RepositoryStatus } from '@prisma/client';
import { createHmac } from 'node:crypto';

import { PrismaService } from '../../core/database/prisma.service';
import { ScansService } from '../scans/scans.service';
import { GithubWebhooksService } from './github-webhooks.service';

const SECRET = 'whsec-at-least-20-characters';
const sign = (body: string) =>
  'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex');

describe('GithubWebhooksService', () => {
  const prisma = {
    githubWebhookDelivery: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    githubInstallation: { findUnique: jest.fn(), update: jest.fn() },
    repository: { updateMany: jest.fn(), findMany: jest.fn() },
    prFlag: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const scans = { request: jest.fn() };
  const jobs = { enabled: true, enqueue: jest.fn(), process: jest.fn() };
  const service = new GithubWebhooksService(
    prisma as unknown as PrismaService,
    {
      getOrThrow: () => ({ webhookSecret: SECRET }),
    } as unknown as ConfigService,
    scans as unknown as ScansService,
    jobs,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((ops: unknown[]) =>
      Promise.all(ops),
    );
    prisma.githubWebhookDelivery.create.mockResolvedValue({});
  });

  describe('verifySignature', () => {
    const body = '{"action":"deleted"}';

    it('accepts the exact HMAC-SHA256 of the raw body', () => {
      expect(() =>
        service.verifySignature(Buffer.from(body), sign(body)),
      ).not.toThrow();
    });

    it('rejects a signature for a different body (tampering)', () => {
      expect(() =>
        service.verifySignature(
          Buffer.from(body),
          sign('{"action":"created"}'),
        ),
      ).toThrow(UnauthorizedException);
    });

    it('rejects a missing signature or body', () => {
      expect(() =>
        service.verifySignature(Buffer.from(body), undefined),
      ).toThrow(UnauthorizedException);
      expect(() => service.verifySignature(undefined, sign(body))).toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('handle', () => {
    it('skips a delivery it has already seen (idempotency)', async () => {
      prisma.githubWebhookDelivery.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 't',
        }),
      );

      await expect(
        service.handle('d-1', 'installation', { action: 'deleted' }),
      ).resolves.toBe('duplicate');
      expect(prisma.githubInstallation.update).not.toHaveBeenCalled();
    });

    it('installation deleted → installation DELETED and its repositories DISCONNECTED', async () => {
      prisma.githubInstallation.findUnique.mockResolvedValue({
        id: 'gi-1',
        installationId: '42',
      });

      const result = await service.handle('d-2', 'installation', {
        action: 'deleted',
        installation: { id: 42 },
      });

      expect(result).toBe('processed');
      expect(prisma.githubInstallation.update).toHaveBeenCalledWith({
        where: { id: 'gi-1' },
        data: { status: InstallationStatus.DELETED, suspendedAt: null },
      });
      expect(prisma.repository.updateMany).toHaveBeenCalledWith({
        where: {
          installationId: 'gi-1',
          status: { not: RepositoryStatus.ARCHIVED },
        },
        data: { status: RepositoryStatus.DISCONNECTED },
      });
      expect(prisma.githubWebhookDelivery.update).toHaveBeenCalled(); // processedAt
    });

    it('installation_repositories removed → those repositories DISCONNECTED', async () => {
      prisma.githubInstallation.findUnique.mockResolvedValue({
        id: 'gi-1',
        installationId: '42',
      });

      await service.handle('d-3', 'installation_repositories', {
        action: 'removed',
        installation: { id: 42 },
        repositories_removed: [{ id: 7 }],
      });

      expect(prisma.repository.updateMany).toHaveBeenCalledWith({
        where: { installationId: 'gi-1', githubRepoId: { in: ['7'] } },
        data: { status: RepositoryStatus.DISCONNECTED },
      });
    });

    it('ignores events for installations not linked to any workspace', async () => {
      prisma.githubInstallation.findUnique.mockResolvedValue(null);

      await expect(
        service.handle('d-4', 'installation', {
          action: 'deleted',
          installation: { id: 99 },
        }),
      ).resolves.toBe('ignored');
    });

    it('releases the delivery claim when processing fails, so GitHub can retry', async () => {
      prisma.githubInstallation.findUnique.mockRejectedValue(
        new Error('db down'),
      );

      await expect(
        service.handle('d-5', 'installation', {
          action: 'deleted',
          installation: { id: 42 },
        }),
      ).rejects.toThrow('db down');
      expect(prisma.githubWebhookDelivery.delete).toHaveBeenCalledWith({
        where: { id: 'd-5' },
      });
    });
  });

  describe('push and pull_request', () => {
    const push = (ref: string, extra: Record<string, unknown> = {}) => ({
      ref,
      installation: { id: 42 },
      repository: { id: 7, default_branch: 'main' },
      ...extra,
    });

    it('a push to the default branch rescans every connected copy of the repo', async () => {
      prisma.repository.findMany.mockResolvedValue([
        { id: 'r-1' },
        { id: 'r-2' },
      ]);

      const result = await service.handle(
        'd-push',
        'push',
        push('refs/heads/main'),
      );

      expect(result).toBe('processed');
      expect(prisma.repository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            githubRepoId: '7',
            installation: expect.objectContaining({
              installationId: '42',
            }) as unknown,
          }) as unknown,
        }),
      );
      expect(scans.request).toHaveBeenCalledWith('r-1', 'WEBHOOK');
      expect(scans.request).toHaveBeenCalledWith('r-2', 'WEBHOOK');
    });

    it('ignores pushes to other branches and branch deletions', async () => {
      await expect(
        service.handle('d-1', 'push', push('refs/heads/feature/x')),
      ).resolves.toBe('ignored');
      await expect(
        service.handle(
          'd-2',
          'push',
          push('refs/heads/main', { deleted: true }),
        ),
      ).resolves.toBe('ignored');
      expect(scans.request).not.toHaveBeenCalled();
    });

    it('a merged PR re-syncs just that PR', async () => {
      prisma.repository.findMany.mockResolvedValue([{ id: 'r-1' }]);

      await service.handle('d-pr', 'pull_request', {
        action: 'closed',
        number: 188,
        installation: { id: 42 },
        repository: { id: 7 },
      });

      expect(jobs.enqueue).toHaveBeenCalledWith(
        'history-sync-pr',
        { repositoryId: 'r-1', number: 188 },
        { singletonKey: 'r-1:188' },
      );
    });

    it('new code on a PR → the PR bot refreshes its comment, once per GitHub repo', async () => {
      prisma.repository.findMany.mockResolvedValue([
        { id: 'r-1', prBotEnabled: false },
        { id: 'r-2', prBotEnabled: true },
        { id: 'r-3', prBotEnabled: true },
      ]);

      await service.handle('d-sync', 'pull_request', {
        action: 'synchronize',
        number: 9,
        installation: { id: 42 },
        repository: { id: 7 },
      });

      const reviews = jobs.enqueue.mock.calls.filter(
        ([name]) => name === 'pr-review',
      );
      expect(reviews).toEqual([
        [
          'pr-review',
          { repositoryId: 'r-2', number: 9 },
          { singletonKey: 'r-2:9' },
        ],
      ]);
    });

    it('a merged or closed PR does not trigger the bot', async () => {
      prisma.repository.findMany.mockResolvedValue([
        { id: 'r-1', prBotEnabled: true },
      ]);
      await service.handle('d-closed', 'pull_request', {
        action: 'closed',
        number: 10,
        installation: { id: 42 },
        repository: { id: 7 },
      });
      expect(
        jobs.enqueue.mock.calls.some(([name]) => name === 'pr-review'),
      ).toBe(false);
    });

    it('a merged PR settles the flags nobody acted on as ignored', async () => {
      prisma.repository.findMany.mockResolvedValue([
        { id: 'r-1', prBotEnabled: true },
      ]);
      await service.handle('d-merged', 'pull_request', {
        action: 'closed',
        number: 11,
        installation: { id: 42 },
        repository: { id: 7 },
        pull_request: { merged: true },
      });
      expect(prisma.prFlag.updateMany).toHaveBeenCalledWith({
        where: { repositoryId: { in: ['r-1'] }, number: 11, outcome: 'OPEN' },
        data: {
          outcome: 'IGNORED',
          reason: 'merged',
          resolvedAt: expect.any(Date) as Date,
        },
      });
    });

    it('ignores PR actions that change nothing we store', async () => {
      await expect(
        service.handle('d-3', 'pull_request', {
          action: 'labeled',
          number: 1,
          installation: { id: 42 },
          repository: { id: 7 },
        }),
      ).resolves.toBe('ignored');
      expect(jobs.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('@synapse comments', () => {
    const env = process.env.REVIEW_PR_BOT;
    afterAll(() => (process.env.REVIEW_PR_BOT = env));
    const comment = (body: string, extra: Record<string, unknown> = {}) => ({
      action: 'created',
      installation: { id: 42 },
      repository: { id: 7 },
      comment: { id: 555, body, user: { type: 'User' } },
      issue: { number: 12, pull_request: {} },
      ...extra,
    });

    it('queues a pr-chat job for a mention in a PR conversation', async () => {
      process.env.REVIEW_PR_BOT = '1';
      prisma.repository.findMany.mockResolvedValue([
        { id: 'r-2', prBotEnabled: true },
      ]);
      await expect(
        service.handle('d-c1', 'issue_comment', comment('@synapse why?')),
      ).resolves.toBe('processed');
      expect(jobs.enqueue).toHaveBeenCalledWith(
        'pr-chat',
        { repositoryId: 'r-2', number: 12, commentId: '555', kind: 'issue' },
        { singletonKey: 'chat:r-2:555' },
      );
    });

    it('queues review-thread mentions with the PR number', async () => {
      process.env.REVIEW_PR_BOT = '1';
      prisma.repository.findMany.mockResolvedValue([
        { id: 'r-2', prBotEnabled: true },
      ]);
      await service.handle(
        'd-c2',
        'pull_request_review_comment',
        comment('@synapse is this safe?', {
          issue: undefined,
          pull_request: { number: 13 },
        }),
      );
      expect(jobs.enqueue).toHaveBeenCalledWith(
        'pr-chat',
        { repositoryId: 'r-2', number: 13, commentId: '555', kind: 'review' },
        { singletonKey: 'chat:r-2:555' },
      );
    });

    it('ignores plain issues, bots, no mention, and REVIEW_PR_BOT off', async () => {
      process.env.REVIEW_PR_BOT = '1';
      prisma.repository.findMany.mockResolvedValue([
        { id: 'r-2', prBotEnabled: true },
      ]);
      await service.handle(
        'd-c3',
        'issue_comment',
        comment('@synapse hi', { issue: { number: 1 } }),
      );
      await service.handle(
        'd-c4',
        'issue_comment',
        comment('@synapse hi', {
          comment: { id: 1, body: '@synapse hi', user: { type: 'Bot' } },
        }),
      );
      await service.handle('d-c5', 'issue_comment', comment('looks good'));
      process.env.REVIEW_PR_BOT = '';
      await service.handle('d-c6', 'issue_comment', comment('@synapse hi'));
      expect(jobs.enqueue).not.toHaveBeenCalled();
    });
  });
});
