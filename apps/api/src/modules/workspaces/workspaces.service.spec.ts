import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Membership } from '@prisma/client';
import { Prisma, WorkspaceRole } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { WorkspacesService } from './workspaces.service';

const W = 'w-1';
const member = (userId: string, role: WorkspaceRole): Membership => ({
  id: `m-${userId}`,
  userId,
  workspaceId: W,
  role,
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe('WorkspacesService', () => {
  let service: WorkspacesService;

  const prisma = {
    workspace: { create: jest.fn() },
    membership: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };

  /** Make findUnique return the given target membership. */
  const target = (m: Membership) =>
    prisma.membership.findUnique.mockResolvedValue(m);

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        WorkspacesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(WorkspacesService);
  });

  describe('create', () => {
    it('makes the creator OWNER and generates a slug when none is given', async () => {
      prisma.workspace.create.mockResolvedValue({
        id: W,
        name: 'Acme Labs',
        slug: 'acme-labs-abc123',
        createdAt: new Date(),
      });

      const result = await service.create('u-1', { name: 'Acme Labs' });

      const args = (
        prisma.workspace.create.mock.calls as unknown[][]
      )[0][0] as {
        data: {
          slug: string;
          memberships: { create: { userId: string; role: WorkspaceRole } };
        };
      };
      expect(args.data.slug).toMatch(/^acme-labs-[a-f0-9]{6}$/);
      expect(args.data.memberships.create).toEqual({
        userId: 'u-1',
        role: WorkspaceRole.OWNER,
      });
      expect(result.role).toBe(WorkspaceRole.OWNER);
    });

    it('returns 409 for a taken slug', async () => {
      prisma.workspace.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 't',
        }),
      );

      await expect(
        service.create('u-1', { name: 'Acme', slug: 'acme' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('changeRole', () => {
    it('lets an ADMIN promote a MEMBER to ADMIN', async () => {
      target(member('u-2', WorkspaceRole.MEMBER));

      await service.changeRole(
        member('u-1', WorkspaceRole.ADMIN),
        'u-2',
        WorkspaceRole.ADMIN,
      );

      expect(prisma.membership.update).toHaveBeenCalledWith({
        where: { id: 'm-u-2' },
        data: { role: WorkspaceRole.ADMIN },
      });
    });

    it('forbids an ADMIN from granting OWNER', async () => {
      target(member('u-2', WorkspaceRole.MEMBER));

      await expect(
        service.changeRole(
          member('u-1', WorkspaceRole.ADMIN),
          'u-2',
          WorkspaceRole.OWNER,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.membership.update).not.toHaveBeenCalled();
    });

    it('forbids an ADMIN from demoting an OWNER', async () => {
      target(member('u-2', WorkspaceRole.OWNER));

      await expect(
        service.changeRole(
          member('u-1', WorkspaceRole.ADMIN),
          'u-2',
          WorkspaceRole.MEMBER,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses to demote the last OWNER (409)', async () => {
      target(member('u-1', WorkspaceRole.OWNER));
      prisma.membership.count.mockResolvedValue(1);

      await expect(
        service.changeRole(
          member('u-1', WorkspaceRole.OWNER),
          'u-1',
          WorkspaceRole.ADMIN,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.membership.update).not.toHaveBeenCalled();
    });

    it('allows demoting an OWNER when another OWNER exists', async () => {
      target(member('u-2', WorkspaceRole.OWNER));
      prisma.membership.count.mockResolvedValue(2);

      await service.changeRole(
        member('u-1', WorkspaceRole.OWNER),
        'u-2',
        WorkspaceRole.ADMIN,
      );

      expect(prisma.membership.update).toHaveBeenCalled();
    });

    it('returns 404 for a user who is not in the workspace', async () => {
      prisma.membership.findUnique.mockResolvedValue(null);

      await expect(
        service.changeRole(
          member('u-1', WorkspaceRole.OWNER),
          'u-9',
          WorkspaceRole.ADMIN,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('removeMember', () => {
    it('lets any member leave (remove themselves)', async () => {
      target(member('u-3', WorkspaceRole.MEMBER));

      await service.removeMember(member('u-3', WorkspaceRole.MEMBER), 'u-3');

      expect(prisma.membership.delete).toHaveBeenCalledWith({
        where: { id: 'm-u-3' },
      });
    });

    it('forbids a MEMBER from removing someone else', async () => {
      target(member('u-2', WorkspaceRole.MEMBER));

      await expect(
        service.removeMember(member('u-3', WorkspaceRole.MEMBER), 'u-2'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('forbids an ADMIN from removing an OWNER', async () => {
      target(member('u-1', WorkspaceRole.OWNER));

      await expect(
        service.removeMember(member('u-2', WorkspaceRole.ADMIN), 'u-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('stops the last OWNER from leaving (409)', async () => {
      target(member('u-1', WorkspaceRole.OWNER));
      prisma.membership.count.mockResolvedValue(1);

      await expect(
        service.removeMember(member('u-1', WorkspaceRole.OWNER), 'u-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.membership.delete).not.toHaveBeenCalled();
    });
  });
});
