import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, Session, User, WorkspaceRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { uniqueSlug } from '../../common/slug';
import { PrismaService } from '../../core/database/prisma.service';
import { REFRESH_REUSE_GRACE_MS } from './auth.constants';
import type { ClientInfo } from './auth.types';
import type {
  AuthResponseDto,
  MeResponseDto,
  PublicUserDto,
} from './dto/auth-response.dto';
import type { LoginDto, SignupDto } from './dto/signup.dto';
import { PasswordService } from './password.service';
import { SignupPolicyService } from './signup-policy.service';
import { TokenService } from './token.service';

/** Result of any flow that logs a user in: response body + the raw refresh token for the cookie. */
export interface IssuedSession extends AuthResponseDto {
  refreshToken: string;
  refreshExpiresAt: Date;
}

const INVALID_CREDENTIALS = 'Invalid email or password.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly signupPolicy: SignupPolicyService,
  ) {}

  /** Throws 403 invite_only when new accounts are closed for this email. */
  assertSignupAllowed(email: string): Promise<void> {
    return this.signupPolicy.assertAllowed(email);
  }

  /** Create a user, their personal workspace (as OWNER) and a first session — atomically. */
  async signup(dto: SignupDto, client: ClientInfo): Promise<IssuedSession> {
    await this.signupPolicy.assertAllowed(dto.email);
    const passwordHash = await this.passwords.hash(dto.password);
    const displayName = dto.name ?? dto.email.split('@')[0];

    let user: User;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: { email: dto.email, name: dto.name ?? null, passwordHash },
        });
        await tx.workspace.create({
          data: {
            name: `${displayName}'s workspace`,
            slug: uniqueSlug(displayName),
            memberships: {
              create: { userId: created.id, role: WorkspaceRole.OWNER },
            },
          },
        });
        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An account with this email already exists.',
        );
      }
      throw error;
    }

    return this.startSession(user, randomUUID(), client);
  }

  async login(dto: LoginDto, client: ClientInfo): Promise<IssuedSession> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    // Same error and same CPU time whether the email is unknown, the user
    // has no password (GitHub-only), or the password is wrong.
    const valid = user?.passwordHash
      ? await this.passwords.verify(user.passwordHash, dto.password)
      : await this.passwords.verifyAgainstDummy(dto.password);

    if (!user || !valid) throw new UnauthorizedException(INVALID_CREDENTIALS);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return this.startSession(user, randomUUID(), client);
  }

  /**
   * Refresh-token rotation with reuse detection:
   *  • valid token → issue a new one in the same family, revoke the old one
   *  • already-rotated token (outside a short grace window) → someone copied it:
   *    revoke the whole family and force a fresh login
   */
  async refresh(
    rawToken: string | undefined,
    client: ClientInfo,
  ): Promise<IssuedSession> {
    if (!rawToken) throw new UnauthorizedException('Missing refresh token.');

    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: this.tokens.hashToken(rawToken) },
      include: { user: true },
    });
    if (!session) throw new UnauthorizedException('Invalid refresh token.');

    const now = new Date();

    if (session.revokedAt) {
      const recentlyRotated =
        session.replacedById !== null &&
        now.getTime() - session.revokedAt.getTime() < REFRESH_REUSE_GRACE_MS;

      if (!recentlyRotated) {
        await this.revokeFamily(session.familyId, now);
        this.logger.warn(
          `Refresh token reuse detected — revoked session family ${session.familyId} (user ${session.userId})`,
        );
      }
      throw new UnauthorizedException('Refresh token has been revoked.');
    }

    if (session.expiresAt <= now) {
      throw new UnauthorizedException('Refresh token has expired.');
    }

    return this.rotate(session, session.user, client, now);
  }

  /** Revoke the session behind this refresh token. Idempotent — always succeeds. */
  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.prisma.session.updateMany({
      where: {
        refreshTokenHash: this.tokens.hashToken(rawToken),
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Deletes the user and every workspace where they are the only member
   * (with all its data). Refuses while they own a workspace that others
   * still use: they must hand it over or remove the others first.
   */
  async deleteAccount(userId: string): Promise<void> {
    const memberships = await this.prisma.membership.findMany({
      where: { userId },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            _count: { select: { memberships: true } },
          },
        },
      },
    });
    const blocking = memberships.filter(
      (m) =>
        m.role === WorkspaceRole.OWNER && m.workspace._count.memberships > 1,
    );
    if (blocking.length > 0) {
      const names = blocking.map((m) => `"${m.workspace.name}"`).join(', ');
      throw new ConflictException(
        `You own ${names}, which other people use. Make someone else the owner, or remove them, before deleting your account.`,
      );
    }
    const solo = memberships
      .filter((m) => m.workspace._count.memberships === 1)
      .map((m) => m.workspace.id);
    await this.prisma.$transaction([
      this.prisma.workspace.deleteMany({ where: { id: { in: solo } } }),
      this.prisma.user.delete({ where: { id: userId } }),
    ]);
    this.logger.log(
      `account ${userId} deleted with ${solo.length} workspace(s)`,
    );
  }

  async me(userId: string): Promise<MeResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          include: { workspace: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found.');

    return {
      ...this.toPublicUser(user),
      memberships: user.memberships.map((m) => ({
        workspaceId: m.workspaceId,
        workspaceName: m.workspace.name,
        workspaceSlug: m.workspace.slug,
        role: m.role,
      })),
    };
  }

  /**
   * Set a new password (after a reset code): every existing session is
   * signed out, and the email counts as verified since the code reached it.
   */
  async setPassword(userId: string, password: string): Promise<User> {
    const passwordHash = await this.passwords.hash(password);
    const now = new Date();
    const [user] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash, lastLoginAt: now },
      }),
      this.prisma.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      }),
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
    return { ...user, emailVerifiedAt: user.emailVerifiedAt ?? now };
  }

  /** Start a new session (new token family) for an already-authenticated user — used by GitHub login. */
  startSessionFor(user: User, client: ClientInfo): Promise<IssuedSession> {
    return this.startSession(user, randomUUID(), client);
  }

  // ─── internals ──────────────────────────────────────────────────────────

  private async startSession(
    user: User,
    familyId: string,
    client: ClientInfo,
  ): Promise<IssuedSession> {
    const refreshToken = this.tokens.generateRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + this.tokens.refreshTtlMs);

    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        familyId,
        refreshTokenHash: this.tokens.hashToken(refreshToken),
        expiresAt: refreshExpiresAt,
        userAgent: client.userAgent?.slice(0, 512),
        ipAddress: client.ipAddress,
      },
    });

    return this.issue(user, session, refreshToken, refreshExpiresAt);
  }

  private async rotate(
    current: Session,
    user: User,
    client: ClientInfo,
    now: Date,
  ): Promise<IssuedSession> {
    const refreshToken = this.tokens.generateRefreshToken();
    const refreshExpiresAt = new Date(now.getTime() + this.tokens.refreshTtlMs);

    const next = await this.prisma.$transaction(async (tx) => {
      const created = await tx.session.create({
        data: {
          userId: user.id,
          familyId: current.familyId,
          refreshTokenHash: this.tokens.hashToken(refreshToken),
          expiresAt: refreshExpiresAt,
          userAgent: client.userAgent?.slice(0, 512),
          ipAddress: client.ipAddress,
        },
      });

      // Conditional update = optimistic lock: only one concurrent refresh wins.
      const { count } = await tx.session.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: now, replacedById: created.id, lastUsedAt: now },
      });
      if (count === 0) {
        // Lost the race to a parallel refresh — throwing rolls back `created`.
        throw new UnauthorizedException('Refresh token has been revoked.');
      }
      return created;
    });

    return this.issue(user, next, refreshToken, refreshExpiresAt);
  }

  private async issue(
    user: User,
    session: Session,
    refreshToken: string,
    refreshExpiresAt: Date,
  ): Promise<IssuedSession> {
    return {
      user: this.toPublicUser(user),
      accessToken: await this.tokens.signAccessToken(user.id, session.id),
      expiresIn: this.tokens.accessTtlSeconds,
      refreshToken,
      refreshExpiresAt,
    };
  }

  private revokeFamily(familyId: string, at: Date) {
    return this.prisma.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: at },
    });
  }

  private toPublicUser(user: User): PublicUserDto {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      emailVerified: !!user.emailVerifiedAt,
    };
  }
}
