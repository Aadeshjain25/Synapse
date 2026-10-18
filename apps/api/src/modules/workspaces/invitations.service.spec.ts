import {
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Membership, WorkspaceInvitation } from '@prisma/client';
import { WorkspaceRole } from '@prisma/client';
import { createHash } from 'node:crypto';

import { PrismaService } from '../../core/database/prisma.service';
import { INVITATION_TTL_MS, InvitationsService } from './invitations.service';
import { PlansService } from '../plans/plans.service';

const NOW = new Date('2026-10-12T10:00:00Z');
const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');

const admin: Membership = {
  id: 'm-1',
  userId: 'u-admin',
  workspaceId: 'w-1',
  role: WorkspaceRole.ADMIN,
  createdAt: NOW,
  updatedAt: NOW,
};

const invitation = (
  overrides: Partial<WorkspaceInvitation> = {},
): WorkspaceInvitation => ({
  id: 'i-1',
  workspaceId: 'w-1',
  email: 'new@example.com',
  role: WorkspaceRole.MEMBER,
  tokenHash: 'hash',
  invitedById: 'u-admin',
  acceptedById: null,
  expiresAt: new Date(NOW.getTime() + 1000),
  acceptedAt: null,
  revokedAt: null,
  createdAt: NOW,
  ...overrides,
});

describe('InvitationsService', () => {
  let service: InvitationsService;

  const prisma = {
    membership: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    user: { findUniqueOrThrow: jest.fn() },
    workspaceInvitation: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const config = {
    getOrThrow: () => ({ webUrl: 'http://localhost:3000' }),
  } as unknown as ConfigService;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => unknown) => fn(prisma),
    );
    service = new InvitationsService(
      prisma as unknown as PrismaService,
      config,
      { assertSeat: jest.fn() } as unknown as PlansService,
    );
  });
  afterEach(() => jest.useRealTimers());

  describe('create', () => {
    it('stores only a hash of the token, revokes older invites, and returns a 7-day link', async () => {
      prisma.membership.findFirst.mockResolvedValue(null);
      prisma.workspaceInvitation.create.mockImplementation(
        ({ data }: { data: Partial<WorkspaceInvitation> }) =>
          Promise.resolve(invitation(data)),
      );

      const result = await service.create(admin, { email: 'new@example.com' });

      const token = new URL(result.acceptUrl).searchParams.get('token') ?? '';
      const created = (
        prisma.workspaceInvitation.create.mock.calls as unknown[][]
      )[0][0] as {
        data: WorkspaceInvitation;
      };
      expect(token.length).toBeGreaterThanOrEqual(40);
      expect(created.data.tokenHash).toBe(sha256(token));
      expect(JSON.stringify(created.data)).not.toContain(token);
      expect(created.data.role).toBe(WorkspaceRole.MEMBER);
      expect(created.data.expiresAt.getTime()).toBe(
        NOW.getTime() + INVITATION_TTL_MS,
      );
      expect(prisma.workspaceInvitation.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          email: 'new@example.com',
          acceptedAt: null,
        }) as unknown,
        data: { revokedAt: NOW },
      });
    });

    it('refuses to invite an existing member (409)', async () => {
      prisma.membership.findFirst.mockResolvedValue({ id: 'm-2' });

      await expect(
        service.create(admin, { email: 'already@example.com' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('accept', () => {
    const asUser = (email: string) =>
      prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u-new', email });

    it('creates the membership with the invited role', async () => {
      prisma.workspaceInvitation.findUnique.mockResolvedValue(
        invitation({ role: WorkspaceRole.ADMIN }),
      );
      asUser('new@example.com');
      prisma.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.membership.findUnique.mockResolvedValue(null);
      prisma.membership.create.mockResolvedValue({
        workspaceId: 'w-1',
        role: WorkspaceRole.ADMIN,
      });

      await expect(service.accept('u-new', 'raw-token')).resolves.toEqual({
        workspaceId: 'w-1',
        role: WorkspaceRole.ADMIN,
      });
      expect(prisma.workspaceInvitation.findUnique).toHaveBeenCalledWith({
        where: { tokenHash: sha256('raw-token') },
      });
    });

    it('returns 404 for an unknown token', async () => {
      prisma.workspaceInvitation.findUnique.mockResolvedValue(null);
      await expect(service.accept('u-new', 'x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('returns 410 for an expired invitation', async () => {
      prisma.workspaceInvitation.findUnique.mockResolvedValue(
        invitation({ expiresAt: new Date(NOW.getTime() - 1) }),
      );
      await expect(service.accept('u-new', 'x')).rejects.toBeInstanceOf(
        GoneException,
      );
    });

    it('returns 410 for a revoked or already-used invitation', async () => {
      prisma.workspaceInvitation.findUnique.mockResolvedValue(
        invitation({ revokedAt: NOW }),
      );
      await expect(service.accept('u-new', 'x')).rejects.toBeInstanceOf(
        GoneException,
      );
    });

    it('returns 403 when logged in with a different email (forwarded link is useless)', async () => {
      prisma.workspaceInvitation.findUnique.mockResolvedValue(invitation());
      asUser('someone-else@example.com');

      await expect(service.accept('u-other', 'x')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.membership.create).not.toHaveBeenCalled();
    });

    it('accepts only once even if two requests race', async () => {
      prisma.workspaceInvitation.findUnique.mockResolvedValue(invitation());
      asUser('new@example.com');
      prisma.workspaceInvitation.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.accept('u-new', 'x')).rejects.toBeInstanceOf(
        GoneException,
      );
      expect(prisma.membership.create).not.toHaveBeenCalled();
    });
  });
});
