import {
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WorkspaceRole } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import type { WorkspaceRequest } from '../workspace.types';
import { WorkspaceAccessGuard } from './workspace-access.guard';

const WORKSPACE_ID = '0b5f8f9e-6d4f-4a43-9a8e-0f6a3f2a1c11';

describe('WorkspaceAccessGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() };
  const prisma = { membership: { findUnique: jest.fn() } };
  const guard = new WorkspaceAccessGuard(
    reflector as unknown as Reflector,
    prisma as unknown as PrismaService,
  );

  const run = (workspaceId: string) => {
    const request = {
      params: { workspaceId },
      user: { id: 'u-1', sessionId: 's-1' },
    } as unknown as WorkspaceRequest;
    const context = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { request, result: guard.canActivate(context) };
  };

  const membership = (role: WorkspaceRole) => ({
    id: 'm-1',
    userId: 'u-1',
    workspaceId: WORKSPACE_ID,
    role,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    reflector.getAllAndOverride.mockReturnValue(undefined);
  });

  it('returns 404 for a malformed workspace id without querying the database', async () => {
    await expect(run('not-a-uuid').result).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.membership.findUnique).not.toHaveBeenCalled();
  });

  it('returns 404 (not 403) when the caller is not a member — existence is not revealed', async () => {
    prisma.membership.findUnique.mockResolvedValue(null);

    await expect(run(WORKSPACE_ID).result).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.membership.findUnique).toHaveBeenCalledWith({
      where: {
        userId_workspaceId: { userId: 'u-1', workspaceId: WORKSPACE_ID },
      },
    });
  });

  it('defaults to MEMBER and attaches the membership to the request', async () => {
    prisma.membership.findUnique.mockResolvedValue(
      membership(WorkspaceRole.MEMBER),
    );

    const { request, result } = run(WORKSPACE_ID);

    await expect(result).resolves.toBe(true);
    expect(request.membership.role).toBe(WorkspaceRole.MEMBER);
  });

  it('returns 403 when the role is below @RequireRole', async () => {
    reflector.getAllAndOverride.mockReturnValue(WorkspaceRole.ADMIN);
    prisma.membership.findUnique.mockResolvedValue(
      membership(WorkspaceRole.MEMBER),
    );

    await expect(run(WORKSPACE_ID).result).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lets a higher role through (OWNER satisfies ADMIN)', async () => {
    reflector.getAllAndOverride.mockReturnValue(WorkspaceRole.ADMIN);
    prisma.membership.findUnique.mockResolvedValue(
      membership(WorkspaceRole.OWNER),
    );

    await expect(run(WORKSPACE_ID).result).resolves.toBe(true);
  });
});
