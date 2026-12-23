import type { INestApplication } from '@nestjs/common';

import { PrismaService } from '../../src/core/database/prisma.service';

/**
 * Password sign-ups must type an emailed code before they can connect repos.
 * Specs about other features skip that step by marking their own accounts
 * verified. Only the given emails: e2e files run in parallel on one
 * database, so verifying everyone would also verify another spec's
 * deliberately unverified account (auth.e2e-spec's email-code test).
 */
export async function verifyEmails(
  app: INestApplication,
  emails: string[],
): Promise<void> {
  await app.get(PrismaService).user.updateMany({
    where: { email: { in: emails }, emailVerifiedAt: null },
    data: { emailVerifiedAt: new Date() },
  });
}
