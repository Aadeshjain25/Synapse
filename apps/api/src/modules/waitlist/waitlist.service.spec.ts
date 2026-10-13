import { PrismaService } from '../../core/database/prisma.service';
import { WaitlistService } from './waitlist.service';

describe('WaitlistService', () => {
  const prisma = { waitlistEntry: { upsert: jest.fn() } };
  const service = new WaitlistService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.waitlistEntry.upsert.mockResolvedValue({});
  });

  it('creates an entry with every field and returns ok', async () => {
    const result = await service.join({
      email: 'lead@acme.com',
      name: 'Lead',
      company: 'Acme',
      role: 'EM',
      teamSize: '11-50',
      message: 'Onboarding is slow',
      source: 'landing',
    });

    expect(result).toEqual({ ok: true });
    expect(prisma.waitlistEntry.upsert).toHaveBeenCalledWith({
      where: { email: 'lead@acme.com' },
      create: {
        email: 'lead@acme.com',
        name: 'Lead',
        company: 'Acme',
        role: 'EM',
        teamSize: '11-50',
        message: 'Onboarding is slow',
        source: 'landing',
      },
      update: {
        name: 'Lead',
        company: 'Acme',
        role: 'EM',
        teamSize: '11-50',
        message: 'Onboarding is slow',
        source: 'landing',
      },
    });
  });

  it('re-submitting only overwrites the fields filled in this time', async () => {
    await service.join({ email: 'lead@acme.com', company: 'Acme Inc' });

    const args = (
      prisma.waitlistEntry.upsert.mock.calls[0] as [
        { update: Record<string, unknown>; create: Record<string, unknown> },
      ]
    )[0];
    expect(args.update).toEqual({ company: 'Acme Inc' });
    expect(args.create).toMatchObject({ email: 'lead@acme.com', name: null });
  });
});
