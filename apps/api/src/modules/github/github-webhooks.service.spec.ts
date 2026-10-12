import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InstallationStatus, Prisma, RepositoryStatus } from '@prisma/client';
import { createHmac } from 'node:crypto';

import { PrismaService } from '../../core/database/prisma.service';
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
    repository: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new GithubWebhooksService(
    prisma as unknown as PrismaService,
    {
      getOrThrow: () => ({ webhookSecret: SECRET }),
    } as unknown as ConfigService,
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
});
