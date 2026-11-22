import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma, Session, User, WorkspaceRole } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { REFRESH_REUSE_GRACE_MS } from './auth.constants';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { SignupPolicyService } from './signup-policy.service';
import { TokenService } from './token.service';

const NOW = new Date('2026-10-12T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const user: User = {
  id: 'u-1',
  email: 'aadesh@example.com',
  name: 'Aadesh Jain',
  avatarUrl: null,
  passwordHash: '$argon2id$hash',
  emailVerifiedAt: null,
  emailCodeHash: null,
  emailCodeExpiresAt: null,
  emailCodeAttempts: 0,
  lastLoginAt: null,
  referredBy: null,
  referredAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const makeSession = (overrides: Partial<Session> = {}): Session => ({
  id: 's-1',
  userId: user.id,
  refreshTokenHash: 'h:rt-old',
  familyId: 'family-1',
  expiresAt: new Date(NOW.getTime() + 10 * DAY),
  revokedAt: null,
  replacedById: null,
  userAgent: null,
  ipAddress: null,
  createdAt: NOW,
  lastUsedAt: null,
  ...overrides,
});

describe('AuthService', () => {
  let service: AuthService;
  let refreshCounter: number;

  const prisma = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    workspace: { create: jest.fn() },
    session: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const passwords = {
    hash: jest.fn().mockResolvedValue('$argon2id$new'),
    verify: jest.fn(),
    verifyAgainstDummy: jest.fn().mockResolvedValue(false),
  };
  const tokens = {
    accessTtlSeconds: 900,
    refreshTtlMs: 30 * DAY,
    signAccessToken: jest.fn().mockResolvedValue('access-jwt'),
    generateRefreshToken: jest.fn(() => `rt-${++refreshCounter}`),
    hashToken: jest.fn((t: string) => `h:${t}`),
  };

  const signupPolicy = { assertAllowed: jest.fn() };

  const client = { userAgent: 'jest', ipAddress: '127.0.0.1' };

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
    refreshCounter = 0;
    signupPolicy.assertAllowed.mockResolvedValue(undefined);
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => unknown) => fn(prisma),
    );
    prisma.session.create.mockImplementation(
      ({ data }: { data: Partial<Session> }) =>
        Promise.resolve(makeSession({ ...data, id: 's-new' })),
    );

    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: PasswordService, useValue: passwords },
        { provide: TokenService, useValue: tokens },
        { provide: SignupPolicyService, useValue: signupPolicy },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  afterEach(() => jest.useRealTimers());

  // ─── signup ──────────────────────────────────────────────────────────────
  describe('signup', () => {
    it('stores a hashed password, creates a personal workspace as OWNER, and starts a session', async () => {
      prisma.user.create.mockResolvedValue({
        ...user,
        passwordHash: '$argon2id$new',
      });

      const result = await service.signup(
        {
          email: user.email,
          password: 'long-enough-pass',
          name: 'Aadesh Jain',
        },
        client,
      );

      expect(passwords.hash).toHaveBeenCalledWith('long-enough-pass');
      expect(prisma.user.create).toHaveBeenCalledWith({
        data: {
          email: user.email,
          name: 'Aadesh Jain',
          passwordHash: '$argon2id$new',
        },
      });

      const workspaceArgs = (
        prisma.workspace.create.mock.calls as unknown[][]
      )[0][0] as {
        data: {
          name: string;
          slug: string;
          memberships: { create: { role: WorkspaceRole } };
        };
      };
      expect(workspaceArgs.data.name).toBe("Aadesh Jain's workspace");
      expect(workspaceArgs.data.slug).toMatch(/^aadesh-jain-[a-f0-9]{6}$/);
      expect(workspaceArgs.data.memberships.create.role).toBe(
        WorkspaceRole.OWNER,
      );

      expect(result).toMatchObject({
        accessToken: 'access-jwt',
        refreshToken: 'rt-1',
        expiresIn: 900,
        user: { id: user.id, email: user.email },
      });
      expect(result.user).not.toHaveProperty('passwordHash');
    });

    it('returns 409 when the email is already registered', async () => {
      prisma.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(
        service.signup(
          { email: user.email, password: 'long-enough-pass' },
          client,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('creates nothing when the signup policy rejects the email (invite-only)', async () => {
      signupPolicy.assertAllowed.mockRejectedValue(
        new ForbiddenException('invite_only'),
      );

      await expect(
        service.signup(
          { email: 'stranger@example.com', password: 'long-enough-pass' },
          client,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(signupPolicy.assertAllowed).toHaveBeenCalledWith(
        'stranger@example.com',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.session.create).not.toHaveBeenCalled();
    });
  });

  // ─── login ───────────────────────────────────────────────────────────────
  describe('login', () => {
    it('logs in with the right password and records lastLoginAt', async () => {
      prisma.user.findUnique.mockResolvedValue(user);
      passwords.verify.mockResolvedValue(true);

      const result = await service.login(
        { email: user.email, password: 'pw' },
        client,
      );

      expect(passwords.verify).toHaveBeenCalledWith(user.passwordHash, 'pw');
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { lastLoginAt: NOW },
      });
      expect(prisma.session.create).toHaveBeenCalledTimes(1);
      expect(result.accessToken).toBe('access-jwt');
    });

    it('rejects a wrong password without creating a session', async () => {
      prisma.user.findUnique.mockResolvedValue(user);
      passwords.verify.mockResolvedValue(false);

      await expect(
        service.login({ email: user.email, password: 'nope' }, client),
      ).rejects.toThrow(
        new UnauthorizedException('Invalid email or password.'),
      );
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it('gives the same error for an unknown email and still spends hashing time', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.login({ email: 'ghost@example.com', password: 'pw' }, client),
      ).rejects.toThrow(
        new UnauthorizedException('Invalid email or password.'),
      );
      expect(passwords.verifyAgainstDummy).toHaveBeenCalledWith('pw');
    });

    it('rejects password login for a GitHub-only user (no password hash)', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...user, passwordHash: null });

      await expect(
        service.login({ email: user.email, password: 'pw' }, client),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(passwords.verify).not.toHaveBeenCalled();
      expect(passwords.verifyAgainstDummy).toHaveBeenCalled();
    });
  });

  // ─── refresh ─────────────────────────────────────────────────────────────
  describe('refresh', () => {
    it('rejects a missing token', async () => {
      await expect(service.refresh(undefined, client)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects an unknown token', async () => {
      prisma.session.findUnique.mockResolvedValue(null);

      await expect(
        service.refresh('rt-unknown', client),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rotates: new session in the same family, old one revoked and linked', async () => {
      prisma.session.findUnique.mockResolvedValue({ ...makeSession(), user });
      prisma.session.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.refresh('rt-old', client);

      expect(prisma.session.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { refreshTokenHash: 'h:rt-old' } }),
      );
      expect(prisma.session.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          familyId: 'family-1',
          refreshTokenHash: 'h:rt-1',
        }) as unknown,
      });
      expect(prisma.session.updateMany).toHaveBeenCalledWith({
        where: { id: 's-1', revokedAt: null },
        data: { revokedAt: NOW, replacedById: 's-new', lastUsedAt: NOW },
      });
      expect(result.refreshToken).toBe('rt-1');
    });

    it('detects reuse of an old token and revokes the whole family', async () => {
      prisma.session.findUnique.mockResolvedValue({
        ...makeSession({
          revokedAt: new Date(NOW.getTime() - 60_000),
          replacedById: 's-2',
        }),
        user,
      });

      await expect(service.refresh('rt-old', client)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.session.updateMany).toHaveBeenCalledWith({
        where: { familyId: 'family-1', revokedAt: null },
        data: { revokedAt: NOW },
      });
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it('does NOT revoke the family for a parallel refresh inside the grace window', async () => {
      prisma.session.findUnique.mockResolvedValue({
        ...makeSession({
          revokedAt: new Date(NOW.getTime() - REFRESH_REUSE_GRACE_MS / 2),
          replacedById: 's-2',
        }),
        user,
      });

      await expect(service.refresh('rt-old', client)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.session.updateMany).not.toHaveBeenCalled();
    });

    it('rejects an expired session', async () => {
      prisma.session.findUnique.mockResolvedValue({
        ...makeSession({ expiresAt: new Date(NOW.getTime() - 1) }),
        user,
      });

      await expect(service.refresh('rt-old', client)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it('fails (and rolls back) when a concurrent refresh already rotated the token', async () => {
      prisma.session.findUnique.mockResolvedValue({ ...makeSession(), user });
      prisma.session.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.refresh('rt-old', client)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  // ─── logout / me ─────────────────────────────────────────────────────────
  describe('logout', () => {
    it('revokes the session that owns the refresh token', async () => {
      await service.logout('rt-old');

      expect(prisma.session.updateMany).toHaveBeenCalledWith({
        where: { refreshTokenHash: 'h:rt-old', revokedAt: null },
        data: { revokedAt: NOW },
      });
    });

    it('is a no-op without a token', async () => {
      await service.logout(undefined);
      expect(prisma.session.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('me', () => {
    it('returns the public user with workspace memberships', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...user,
        memberships: [
          {
            workspaceId: 'w-1',
            role: WorkspaceRole.OWNER,
            workspace: { name: 'Synapse Demo', slug: 'synapse-demo' },
          },
        ],
      });

      const me = await service.me(user.id);

      expect(me).toEqual({
        id: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: null,
        emailVerified: false,
        memberships: [
          {
            workspaceId: 'w-1',
            workspaceName: 'Synapse Demo',
            workspaceSlug: 'synapse-demo',
            role: WorkspaceRole.OWNER,
          },
        ],
      });
    });
  });
});
