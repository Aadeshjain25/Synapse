import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import { PrismaService } from '../../../core/database/prisma.service';
import type { AuthenticatedRequest } from '../auth.types';

/** Error code the web app maps to "Verify your email first". */
export const EMAIL_NOT_VERIFIED = 'email_not_verified';

/**
 * On actions that create work (connecting repos, starting scans): the
 * account must have proved its email. Reading stays open.
 */
@Injectable()
export class VerifiedEmailGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user) return true; // public routes: other guards decide
    const user = await this.prisma.user.findUnique({
      where: { id: req.user.id },
      select: { emailVerifiedAt: true },
    });
    if (!user?.emailVerifiedAt)
      throw new ForbiddenException(EMAIL_NOT_VERIFIED);
    return true;
  }
}
