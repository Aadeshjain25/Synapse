import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

import { PrismaService } from '../../core/database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

/** How long a code works. */
const CODE_TTL_MS = 15 * 60_000;
/** Wrong guesses before the code is thrown away (a new one must be sent). */
const MAX_ATTEMPTS = 5;
/** Least time between two codes for one account. */
const RESEND_AFTER_MS = 60_000;

const hash = (code: string) => createHash('sha256').update(code).digest('hex');

/**
 * Proves a password sign-up owns its email: a 6-digit code is emailed and
 * must be typed back. GitHub sign-ups are verified by GitHub already.
 */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notify?: NotificationsService,
  ) {}

  /** Make and email a new code (replacing any old one). */
  async send(userId: string, opts: { force?: boolean } = {}): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.emailVerifiedAt) return;
    const now = Date.now();
    const sentAt = user.emailCodeExpiresAt
      ? user.emailCodeExpiresAt.getTime() - CODE_TTL_MS
      : 0;
    if (!opts.force && now - sentAt < RESEND_AFTER_MS) {
      throw new HttpException(
        'Wait a minute before asking for a new code.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        emailCodeHash: hash(code),
        emailCodeExpiresAt: new Date(now + CODE_TTL_MS),
        emailCodeAttempts: 0,
      },
    });
    const sent = await this.notify?.emailCode(user.email, code);
    if (!sent) this.logger.warn(`Sign-up code for ${userId} was not emailed`);
  }

  /** Check a typed code; on success the email is verified. */
  async verify(userId: string, raw: string): Promise<void> {
    const code = raw.replace(/\s+/g, '');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new BadRequestException('code_invalid');
    if (user.emailVerifiedAt) return;
    if (
      !user.emailCodeHash ||
      !user.emailCodeExpiresAt ||
      user.emailCodeExpiresAt.getTime() < Date.now() ||
      user.emailCodeAttempts >= MAX_ATTEMPTS
    ) {
      throw new BadRequestException('code_expired');
    }
    const ok =
      /^\d{6}$/.test(code) &&
      timingSafeEqual(
        Buffer.from(hash(code), 'hex'),
        Buffer.from(user.emailCodeHash, 'hex'),
      );
    if (!ok) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { emailCodeAttempts: { increment: 1 } },
      });
      throw new BadRequestException('code_invalid');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        emailVerifiedAt: new Date(),
        emailCodeHash: null,
        emailCodeExpiresAt: null,
        emailCodeAttempts: 0,
      },
    });
  }
}
