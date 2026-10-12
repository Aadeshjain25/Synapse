import { SetMetadata } from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';

export const REQUIRED_ROLE_KEY = 'requiredWorkspaceRole';

/**
 * Minimum workspace role for a route (default for workspace routes: MEMBER).
 * Works together with WorkspaceAccessGuard.
 */
export const RequireRole = (role: WorkspaceRole) =>
  SetMetadata(REQUIRED_ROLE_KEY, role);
