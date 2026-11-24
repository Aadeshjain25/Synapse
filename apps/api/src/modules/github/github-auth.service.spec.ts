import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { AuthProvider, User, WorkspaceRole } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { AuthService } from '../auth/auth.service';
import { GithubApiService } from './github-api.service';
import { GithubAuthService } from './github-auth.service';

const user = (overrides: Partial<User> = {}): User => ({
  id: 'u-1',
  email: 'dev@example.com',
  name: 'Dev',
  avatarUrl: null,
  passwordHash: null,
  emailVerifiedAt: new Date(),
  emailCodeHash: null,
  emailCodeExpiresAt: null,
  emailCodeAttempts: 0,
  lastLoginAt: null,
  referredBy: null,
  referredAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe('GithubAuthService', () => {
  const prisma = {
    authIdentity: {
      findUnique: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    workspace: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  const github = {
    getUser: jest.fn().mockResolvedValue({
      id: 101,
      login: 'devgh',
      name: 'Dev GH',
      avatar_url: 'https://avatars/x',
    }),
    getUserEmails: jest.fn(),
  };
  const auth = {
    startSessionFor: jest.fn().mockResolvedValue({ accessToken: 'at' }),
    assertSignupAllowed: jest.fn(),
  };
  const service = new GithubAuthService(
    prisma as unknown as PrismaService,
    github as unknown as GithubApiService,
    auth as unknown as AuthService,
  );
  const client = { userAgent: 'jest' };

  beforeEach(() => {
    jest.clearAllMocks();
    auth.assertSignupAllowed.mockResolvedValue(undefined);
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => unknown) => fn(prisma),
    );
    prisma.user.update.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve(user({ id: where.id })),
    );
  });

  it('logs in a returning GitHub user via their linked identity', async () => {
    prisma.authIdentity.findUnique.mockResolvedValue({
      id: 'ai-1',
      user: user(),
    });

    await service.login('gho_x', client);

    expect(prisma.authIdentity.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider_providerUserId: {
            provider: AuthProvider.GITHUB,
            providerUserId: '101',
          },
        },
      }),
    );
    expect(github.getUserEmails).not.toHaveBeenCalled();
    expect(auth.startSessionFor).toHaveBeenCalled();
  });

  it('links GitHub to an existing account with the same VERIFIED email', async () => {
    prisma.authIdentity.findUnique.mockResolvedValue(null);
    github.getUserEmails.mockResolvedValue([
      { email: 'Dev@Example.com', primary: true, verified: true },
    ]);
    prisma.user.findUnique.mockResolvedValue(user());

    await service.login('gho_x', client);

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'dev@example.com' },
    });
    expect(prisma.authIdentity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'u-1',
        providerUserId: '101',
      }) as unknown,
    });
  });

  it('refuses to auto-link to an account whose email was never verified (takeover protection)', async () => {
    prisma.authIdentity.findUnique.mockResolvedValue(null);
    github.getUserEmails.mockResolvedValue([
      { email: 'dev@example.com', primary: true, verified: true },
    ]);
    prisma.user.findUnique.mockResolvedValue(user({ emailVerifiedAt: null }));

    await expect(service.login('gho_x', client)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.authIdentity.create).not.toHaveBeenCalled();
    expect(auth.startSessionFor).not.toHaveBeenCalled();
  });

  it('creates a new verified user + personal workspace (OWNER) for a new GitHub user', async () => {
    prisma.authIdentity.findUnique.mockResolvedValue(null);
    github.getUserEmails.mockResolvedValue([
      { email: 'old@example.com', primary: false, verified: true },
      { email: 'new@example.com', primary: true, verified: true },
    ]);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(
      user({ id: 'u-new', email: 'new@example.com' }),
    );

    await service.login('gho_x', client);

    const created = (prisma.user.create.mock.calls as unknown[][])[0][0] as {
      data: { email: string; emailVerifiedAt: Date; passwordHash?: string };
    };
    expect(created.data.email).toBe('new@example.com');
    expect(created.data.emailVerifiedAt).toBeInstanceOf(Date);
    expect(created.data.passwordHash).toBeUndefined();
    const ws = (prisma.workspace.create.mock.calls as unknown[][])[0][0] as {
      data: { memberships: { create: { role: WorkspaceRole } } };
    };
    expect(ws.data.memberships.create.role).toBe(WorkspaceRole.OWNER);
  });

  it('does not create an account for a new GitHub user when signups are invite-only', async () => {
    prisma.authIdentity.findUnique.mockResolvedValue(null);
    github.getUserEmails.mockResolvedValue([
      { email: 'stranger@example.com', primary: true, verified: true },
    ]);
    prisma.user.findUnique.mockResolvedValue(null);
    auth.assertSignupAllowed.mockRejectedValue(
      new ForbiddenException('invite_only'),
    );

    await expect(service.login('gho_x', client)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(auth.assertSignupAllowed).toHaveBeenCalledWith(
      'stranger@example.com',
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(auth.startSessionFor).not.toHaveBeenCalled();
  });

  it('refuses GitHub accounts without any verified email', async () => {
    prisma.authIdentity.findUnique.mockResolvedValue(null);
    github.getUserEmails.mockResolvedValue([
      { email: 'x@example.com', primary: true, verified: false },
    ]);

    await expect(service.login('gho_x', client)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
