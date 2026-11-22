import { claimReferral, parseRef } from './referral';

describe('parseRef', () => {
  it('accepts simple creator codes, lower-cased', () => {
    expect(parseRef('Harshita')).toBe('harshita');
    expect(parseRef(' dev_guy-23 ')).toBe('dev_guy-23');
  });

  it('rejects junk, too short, too long and non-strings', () => {
    expect(parseRef('a')).toBeNull();
    expect(parseRef('-start')).toBeNull();
    expect(parseRef('has space')).toBeNull();
    expect(parseRef('<script>')).toBeNull();
    expect(parseRef('x'.repeat(41))).toBeNull();
    expect(parseRef(undefined)).toBeNull();
    expect(parseRef(42)).toBeNull();
  });
});

describe('claimReferral', () => {
  const NOW = new Date('2026-11-23T10:00:00Z');
  const updateMany = jest.fn();
  const prisma = { user: { updateMany } } as never;

  it('credits a new, unreferred account once, inside the claim window', async () => {
    updateMany.mockResolvedValue({ count: 1 });
    await expect(claimReferral(prisma, 'u-1', 'harshita', NOW)).resolves.toBe(
      true,
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'u-1',
        referredBy: null,
        createdAt: { gte: new Date('2026-11-21T10:00:00Z') },
      },
      data: { referredBy: 'harshita', referredAt: NOW },
    });
  });

  it('applies nothing to an old or already-referred account', async () => {
    updateMany.mockResolvedValue({ count: 0 });
    await expect(claimReferral(prisma, 'u-1', 'harshita', NOW)).resolves.toBe(
      false,
    );
  });
});
