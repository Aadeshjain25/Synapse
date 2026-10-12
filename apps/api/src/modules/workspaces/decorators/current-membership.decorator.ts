import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Membership } from '@prisma/client';

import type { WorkspaceRequest } from '../workspace.types';

/** The caller's membership in the :workspaceId workspace (set by WorkspaceAccessGuard). */
export const CurrentMembership = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Membership =>
    ctx.switchToHttp().getRequest<WorkspaceRequest>().membership,
);
