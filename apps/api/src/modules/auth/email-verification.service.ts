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

/** A code is only good for what it was sent for: a sign-up code can't reset a password. */
export type CodePurpose = 'verify' | 'reset';

const hash = (purpose: CodePurpose, code: string) =>
  createHash('sha256').update(`${purpose}:${code}`).digest('hex');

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

  /**
   * Make and email a new code (replacing any old one). `verify` is for a new
   * sign-up; `reset` is for a forgotten password and works for any account.
   */
  async send(
    userId: string,
    opts: { force?: boolean; purpose?: CodePurpose } = {},
  ): Promise<void> {
    const purpose = opts.purpose ?? 'verify';
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || (purpose === 'verify' && user.emailVerifiedAt)) return;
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
        emailCodeHash: hash(purpose, code),
        emailCodeExpiresAt: new Date(now + CODE_TTL_MS),
        emailCodeAttempts: 0,
      },
    });
    const sent =
      purpose === 'reset'
        ? await this.notify?.resetCode(user.email, code)
        : await this.notify?.emailCode(user.email, code);
    if (!sent) this.logger.warn(`Sign-up code for ${userId} was not emailed`);
  }

  /** Check a typed code; on success the email is verified. */
  async verify(userId: string, raw: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.emailVerifiedAt) return;
    await this.consume(userId, raw, 'verify');
    await this.prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
  }

  /**
   * Check a typed code and use it up. Throws code_invalid (wrong, counted)
   * or code_expired (old, used up, or too many wrong tries).
   *
   * The try is counted before the code is compared, in one statement, so
   * guesses sent in parallel can't get past the five-try limit.
   */
  async consume(
    userId: string,
    raw: string,
    purpose: CodePurpose,
  ): Promise<void> {
    const code = raw.replace(/\s+/g, '');
    const counted = await this.prisma.user.updateMany({
      where: {
        id: userId,
        emailCodeHash: { not: null },
        emailCodeExpiresAt: { gt: new Date() },
        emailCodeAttempts: { lt: MAX_ATTEMPTS },
      },
      data: { emailCodeAttempts: { increment: 1 } },
    });
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { emailCodeHash: true },
    });
    if (!user) throw new BadRequestException('code_invalid');
    if (counted.count === 0 || !user.emailCodeHash) {
      throw new BadRequestException('code_expired');
    }
    const ok =
      /^\d{6}$/.test(code) &&
      timingSafeEqual(
        Buffer.from(hash(purpose, code), 'hex'),
        Buffer.from(user.emailCodeHash, 'hex'),
      );
    if (!ok) throw new BadRequestException('code_invalid');
    // Use it up. Only one request can clear this exact code.
    const used = await this.prisma.user.updateMany({
      where: { id: userId, emailCodeHash: user.emailCodeHash },
      data: {
        emailCodeHash: null,
        emailCodeExpiresAt: null,
        emailCodeAttempts: 0,
      },
    });
    if (used.count === 0) throw new BadRequestException('code_expired');
  }
}
