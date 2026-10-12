import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WorkspaceRole } from '@prisma/client';

import { isUuid } from '../../../common/uuid';
import { PrismaService } from '../../../core/database/prisma.service';
import { REQUIRED_ROLE_KEY } from '../decorators/require-role.decorator';
import { hasAtLeast } from '../workspace-roles';
import type { WorkspaceRequest } from '../workspace.types';

/**
 * The tenant boundary. For every route with a `:workspaceId` param:
 *  1. the caller must be a member of that workspace — otherwise **404**
 *     (we don't reveal that a workspace the caller can't see even exists);
 *  2. the caller's role must be ≥ the route's @RequireRole — otherwise **403**.
 * On success the membership is attached to the request for services to use.
 *
 * Runs after the global JwtAuthGuard, so `request.user` is always set here.
 */
@Injectable()
export class WorkspaceAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<WorkspaceRequest>();
    const workspaceId = request.params.workspaceId;

    if (!isUuid(workspaceId)) throw this.notFound();

    const membership = await this.prisma.membership.findUnique({
      where: {
        userId_workspaceId: { userId: request.user.id, workspaceId },
      },
    });
    if (!membership) throw this.notFound();

    const required =
      this.reflector.getAllAndOverride<WorkspaceRole | undefined>(
        REQUIRED_ROLE_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? WorkspaceRole.MEMBER;

    if (!hasAtLeast(membership.role, required)) {
      throw new ForbiddenException(
        `This action requires the ${required} role in this workspace.`,
      );
    }

    request.membership = membership;
    return true;
  }

  private notFound() {
    return new NotFoundException('Workspace not found.');
  }
}
