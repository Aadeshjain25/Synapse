import type { Membership } from '@prisma/client';

import type { AuthenticatedRequest } from '../auth/auth.types';

export type WorkspaceRequest = AuthenticatedRequest & {
  membership: Membership;
};
