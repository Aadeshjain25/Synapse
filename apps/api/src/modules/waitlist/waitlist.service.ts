import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../../core/database/prisma.service';
import type { JoinWaitlistDto } from './dto/join-waitlist.dto';

@Injectable()
export class WaitlistService {
  private readonly logger = new Logger(WaitlistService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Idempotent: the same email submitting twice updates its row instead of
   * failing, and the response never reveals whether the email was already
   * on the list.
   */
  async join(dto: JoinWaitlistDto): Promise<{ ok: true }> {
    const { email, ...details } = dto;
    const fields = {
      name: details.name ?? null,
      company: details.company ?? null,
      role: details.role ?? null,
      teamSize: details.teamSize ?? null,
      message: details.message ?? null,
      source: details.source ?? null,
    };

    // Only overwrite fields the person actually filled in this time.
    const update = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== null),
    );

    await this.prisma.waitlistEntry.upsert({
      where: { email },
      create: { email, ...fields },
      update,
    });
    this.logger.log(`Waitlist signup (${fields.source ?? 'unknown source'})`);
    return { ok: true };
  }
}
