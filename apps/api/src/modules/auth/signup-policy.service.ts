import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AuthConfig } from '../../config/auth.config';
import { PrismaService } from '../../core/database/prisma.service';
import { isDisposableEmail } from './disposable-domains';

/** Error code the web app maps to "Please use a real email". */
export const DISPOSABLE_EMAIL = 'disposable_email';

/** Error code the web app maps to "Synapse is invite-only right now". */
export const INVITE_ONLY = 'invite_only';

/**
 * Decides who may create an account. With SIGNUPS_OPEN=false (the soft launch)
 * a new account needs one of:
 *  • the email (or its @domain) in SIGNUP_ALLOWLIST
 *  • a pending, unexpired workspace invitation for that email
 * Existing users can always log in — this only guards account creation.
 */
@Injectable()
export class SignupPolicyService {
  private readonly open: boolean;
  private readonly allowlist: string[];

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    const auth = config.getOrThrow<AuthConfig>('auth');
    this.open = auth.signupsOpen;
    this.allowlist = auth.signupAllowlist;
  }

  async assertAllowed(rawEmail: string): Promise<void> {
    // Throwaway inboxes never get an account, open sign-ups or not.
    if (isDisposableEmail(rawEmail)) {
      throw new BadRequestException(DISPOSABLE_EMAIL);
    }
    if (this.open) return;

    const email = rawEmail.trim().toLowerCase();
    const domain = email.slice(email.lastIndexOf('@'));
    if (this.allowlist.includes(email) || this.allowlist.includes(domain)) {
      return;
    }

    const invitation = await this.prisma.workspaceInvitation.findFirst({
      where: {
        email,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (invitation) return;

    throw new ForbiddenException(INVITE_ONLY);
  }
}
