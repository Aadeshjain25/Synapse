import { BadRequestException, HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { EmailVerificationService } from './email-verification.service';

const hash = (c: string) => createHash('sha256').update(c).digest('hex');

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
    },
  };
  const notify = { emailCode: jest.fn(() => Promise.resolve(true)) };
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
});
