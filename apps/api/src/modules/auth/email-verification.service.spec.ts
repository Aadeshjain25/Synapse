import { BadRequestException, HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { EmailVerificationService } from './email-verification.service';

const hash = (c: string, purpose = 'verify') =>
  createHash('sha256').update(`${purpose}:${c}`).digest('hex');

describe('EmailVerificationService', () => {
  let row: Record<string, unknown>;
  const prisma = {
    user: {
      findUnique: jest.fn(() => Promise.resolve(row)),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        for (const [k, v] of Object.entries(data))
          row[k] =
            v && typeof v === 'object' && 'increment' in v
              ? (row[k] as number) + (v as { increment: number }).increment
              : v;
        return Promise.resolve(row);
      }),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const w = where as {
            emailCodeHash?: string | { not: null };
            emailCodeExpiresAt?: { gt: Date };
            emailCodeAttempts?: { lt: number };
          };
          const matches =
            (w.emailCodeHash === undefined ||
              (typeof w.emailCodeHash === 'string'
                ? row.emailCodeHash === w.emailCodeHash
                : row.emailCodeHash !== null)) &&
            (!w.emailCodeExpiresAt ||
              (row.emailCodeExpiresAt instanceof Date &&
                row.emailCodeExpiresAt > w.emailCodeExpiresAt.gt)) &&
            (!w.emailCodeAttempts ||
              (row.emailCodeAttempts as number) < w.emailCodeAttempts.lt);
          if (!matches) return Promise.resolve({ count: 0 });
          for (const [k, v] of Object.entries(data))
            row[k] =
              v && typeof v === 'object' && 'increment' in v
                ? (row[k] as number) + (v as { increment: number }).increment
                : v;
          return Promise.resolve({ count: 1 });
        },
      ),
    },
  };
  const notify = {
    emailCode: jest.fn(() => Promise.resolve(true)),
    resetCode: jest.fn(() => Promise.resolve(true)),
  };
  const service = new EmailVerificationService(
    prisma as never,
    notify as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    row = {
      id: 'u-1',
      email: 'dev@example.com',
      emailVerifiedAt: null,
      emailCodeHash: null,
      emailCodeExpiresAt: null,
      emailCodeAttempts: 0,
    };
  });

  it('emails a 6-digit code and stores only its hash', async () => {
    await service.send('u-1', { force: true });
    const code = (notify.emailCode.mock.calls[0] as unknown as string[])[1];
    expect(code).toMatch(/^\d{6}$/);
    expect(row.emailCodeHash).toBe(hash(code));
  });

  it('refuses a second code within a minute', async () => {
    await service.send('u-1', { force: true });
    await expect(service.send('u-1')).rejects.toBeInstanceOf(HttpException);
  });

  it('verifies the right code and clears it', async () => {
    await service.send('u-1', { force: true });
    const code = (notify.emailCode.mock.calls[0] as unknown as string[])[1];
    await service.verify('u-1', ` ${code.slice(0, 3)} ${code.slice(3)} `);
    expect(row.emailVerifiedAt).toBeInstanceOf(Date);
    expect(row.emailCodeHash).toBeNull();
  });

  it('counts wrong codes and gives up after five', async () => {
    row.emailCodeHash = hash('123456');
    row.emailCodeExpiresAt = new Date(Date.now() + 60_000);
    for (let i = 0; i < 5; i++)
      await expect(service.verify('u-1', '000000')).rejects.toThrow(
        'code_invalid',
      );
    await expect(service.verify('u-1', '123456')).rejects.toThrow(
      'code_expired',
    );
    expect(row.emailVerifiedAt).toBeNull();
  });

  it('rejects an expired code', async () => {
    row.emailCodeHash = hash('123456');
    row.emailCodeExpiresAt = new Date(Date.now() - 1);
    await expect(service.verify('u-1', '123456')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('does not accept a sign-up code as a password-reset code', async () => {
    await service.send('u-1', { force: true });
    const code = (notify.emailCode.mock.calls[0] as unknown as string[])[1];
    await expect(service.consume('u-1', code, 'reset')).rejects.toThrow(
      'code_invalid',
    );
  });

  it('accepts a reset code for a reset', async () => {
    await service.send('u-1', { force: true, purpose: 'reset' });
    const code = (notify.resetCode.mock.calls[0] as unknown as string[])[1];
    await expect(
      service.consume('u-1', code, 'reset'),
    ).resolves.toBeUndefined();
    expect(row.emailCodeHash).toBeNull();
  });

  it('counts every try, so parallel guesses cannot pass the limit', async () => {
    row.emailCodeHash = hash('123456');
    row.emailCodeExpiresAt = new Date(Date.now() + 60_000);
    const tries = await Promise.allSettled(
      Array.from({ length: 20 }, () => service.verify('u-1', '000000')),
    );
    expect(tries.every((t) => t.status === 'rejected')).toBe(true);
    expect(row.emailCodeAttempts).toBe(5);
  });
});
