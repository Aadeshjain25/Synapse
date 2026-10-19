import type { ConfigService } from '@nestjs/config';

import type { PrismaService } from '../../core/database/prisma.service';
import type { EmailService } from './email.service';
import { NotificationsService } from './notifications.service';

const NOW = new Date('2026-10-20T10:00:00Z');

function setup(opts: { emailOn: boolean; claimed: number }) {
  const prisma = {
    workspace: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'w1',
          name: 'Acme',
          trialEndsAt: new Date(NOW.getTime() + 2.5 * 86_400_000),
        },
      ]),
      updateMany: jest.fn().mockResolvedValue({ count: opts.claimed }),
    },
    membership: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ user: { email: 'owner@acme.test' } }]),
    },
  };
  const email = {
    enabled: opts.emailOn,
    send: jest.fn().mockResolvedValue(true),
  };
  const config = {
    getOrThrow: (k: string) =>
      k === 'app'
        ? { webUrl: 'https://asksynapse.in', nodeEnv: 'test' }
        : { supportEmail: 'support@asksynapse.in' },
  } as unknown as ConfigService;
  const service = new NotificationsService(
    prisma as unknown as PrismaService,
    email as unknown as EmailService,
    config,
  );
  return { service, prisma, email };
}

describe('NotificationsService.sweepTrials', () => {
  it('emails owners once, claiming the workspace before sending', async () => {
    const { service, prisma, email } = setup({ emailOn: true, claimed: 1 });
    expect(await service.sweepTrials(NOW)).toBe(1);
    expect(prisma.workspace.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', trialReminderSentAt: null },
      data: { trialReminderSentAt: NOW },
    });
    const [to, mail] = email.send.mock.calls[0] as [
      string[],
      { subject: string },
    ];
    expect(to).toEqual(['owner@acme.test']);
    expect(mail.subject).toBe('Your Synapse trial ends in 3 days');
  });

  it('skips a workspace another instance already claimed', async () => {
    const { service, email } = setup({ emailOn: true, claimed: 0 });
    expect(await service.sweepTrials(NOW)).toBe(0);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('does nothing (and claims nothing) while email is off', async () => {
    const { service, prisma } = setup({ emailOn: false, claimed: 1 });
    expect(await service.sweepTrials(NOW)).toBe(0);
    expect(prisma.workspace.findMany).not.toHaveBeenCalled();
  });
});
