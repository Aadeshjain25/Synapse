import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AuthConfig } from '../../config/auth.config';
import { PrismaService } from '../../core/database/prisma.service';
import { SignupPolicyService } from './signup-policy.service';

describe('SignupPolicyService', () => {
  const prisma = { workspaceInvitation: { findFirst: jest.fn() } };

  const make = (auth: Partial<AuthConfig>) =>
    new SignupPolicyService(
      prisma as unknown as PrismaService,
      {
        getOrThrow: () => ({
          signupsOpen: false,
          signupAllowlist: [],
          ...auth,
        }),
      } as unknown as ConfigService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.workspaceInvitation.findFirst.mockResolvedValue(null);
  });

  it('allows everyone when signups are open', async () => {
    await expect(
      make({ signupsOpen: true }).assertAllowed('anyone@example.com'),
    ).resolves.toBeUndefined();
    expect(prisma.workspaceInvitation.findFirst).not.toHaveBeenCalled();
  });

  it('rejects throwaway inboxes even when signups are open', async () => {
    await expect(
      make({ signupsOpen: true }).assertAllowed('x@Mailinator.com'),
    ).rejects.toThrow('disposable_email');
  });

  it('allows an allow-listed email, case-insensitively', async () => {
    await expect(
      make({ signupAllowlist: ['founder@synapse.dev'] }).assertAllowed(
        ' Founder@Synapse.dev ',
      ),
    ).resolves.toBeUndefined();
  });

  it('allows an allow-listed domain', async () => {
    await expect(
      make({ signupAllowlist: ['@acme.com'] }).assertAllowed('dev@acme.com'),
    ).resolves.toBeUndefined();
  });

  it('allows an email with a pending, unexpired invitation', async () => {
    prisma.workspaceInvitation.findFirst.mockResolvedValue({ id: 'inv-1' });

    await expect(
      make({}).assertAllowed('invited@example.com'),
    ).resolves.toBeUndefined();

    const where = (
      prisma.workspaceInvitation.findFirst.mock.calls[0] as [
        { where: Record<string, unknown> },
      ]
    )[0].where;
    expect(where).toMatchObject({
      email: 'invited@example.com',
      acceptedAt: null,
      revokedAt: null,
    });
    expect(where.expiresAt).toEqual({ gt: expect.any(Date) as Date });
  });

  it('rejects everyone else with invite_only', async () => {
    const error = await make({ signupAllowlist: ['@acme.com'] })
      .assertAllowed('stranger@example.com')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).message).toBe('invite_only');
  });

  it('does not treat a domain-looking suffix as a match', async () => {
    await expect(
      make({ signupAllowlist: ['@acme.com'] }).assertAllowed('dev@notacme.com'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
