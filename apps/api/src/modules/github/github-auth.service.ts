import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { AuthProvider, User, WorkspaceRole } from '@prisma/client';

import { uniqueSlug } from '../../common/slug';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthService, IssuedSession } from '../auth/auth.service';
import type { ClientInfo } from '../auth/auth.types';
import { GithubApiService } from './github-api.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * "Sign in with GitHub".
 *  1. Known GitHub identity            → log that user in
 *  2. Unknown identity, email matches  → link to the existing account, but ONLY
 *     if that account's email is verified (otherwise someone could pre-register
 *     a victim's email with a password and later take over the account)
 *  3. Otherwise                        → new user (email verified by GitHub) +
 *                                        personal workspace
 * The GitHub user token is used for these calls only and never stored.
 */
@Injectable()
export class GithubAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
    private readonly auth: AuthService,
    @Optional() private readonly notify?: NotificationsService,
  ) {}

  async login(
    githubUserToken: string,
    client: ClientInfo,
  ): Promise<IssuedSession> {
    const ghUser = await this.github.getUser(githubUserToken);
    const providerUserId = String(ghUser.id);

    const identity = await this.prisma.authIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: AuthProvider.GITHUB,
          providerUserId,
        },
      },
      include: { user: true },
    });

    let user: User;
    if (identity) {
      user = identity.user;
      await this.prisma.authIdentity.update({
        where: { id: identity.id },
        data: { username: ghUser.login },
      });
    } else {
      const email = await this.primaryVerifiedEmail(githubUserToken);
      const existing = await this.prisma.user.findUnique({ where: { email } });

      if (existing) {
        if (!existing.emailVerifiedAt) {
          throw new ConflictException('email_exists_unverified');
        }
        await this.prisma.authIdentity.create({
          data: {
            userId: existing.id,
            provider: AuthProvider.GITHUB,
            providerUserId,
            username: ghUser.login,
          },
        });
        user = existing;
      } else {
        await this.auth.assertSignupAllowed(email);
        user = await this.createUser(
          email,
          ghUser.name ?? ghUser.login,
          ghUser.avatar_url,
          {
            providerUserId,
            username: ghUser.login,
          },
        );
        void this.notify?.welcome(user.id);
      }
    }

    user = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: new Date(),
        avatarUrl: user.avatarUrl ?? ghUser.avatar_url,
      },
    });

    return this.auth.startSessionFor(user, client);
  }

  private async primaryVerifiedEmail(token: string): Promise<string> {
    const emails = await this.github.getUserEmails(token);
    const chosen =
      emails.find((e) => e.primary && e.verified) ??
      emails.find((e) => e.verified);
    if (!chosen) throw new BadRequestException('no_verified_email');
    return chosen.email.trim().toLowerCase();
  }

  private createUser(
    email: string,
    name: string,
    avatarUrl: string | null,
    identity: { providerUserId: string; username: string },
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          name,
          avatarUrl,
          emailVerifiedAt: new Date(),
          identities: {
            create: { provider: AuthProvider.GITHUB, ...identity },
          },
        },
      });
      await tx.workspace.create({
        data: {
          name: `${name}'s workspace`,
          slug: uniqueSlug(name),
          memberships: {
            create: { userId: user.id, role: WorkspaceRole.OWNER },
          },
        },
      });
      return user;
    });
  }
}
