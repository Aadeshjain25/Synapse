import type { INestApplication } from '@nestjs/common';

import { PrismaService } from '../../src/core/database/prisma.service';

/**
 * Password sign-ups must type an emailed code before they can connect repos.
 * Specs about other features skip that step by marking everyone verified.
 */
export async function verifyAllEmails(app: INestApplication): Promise<void> {
  await app.get(PrismaService).user.updateMany({
    where: { emailVerifiedAt: null },
    data: { emailVerifiedAt: new Date() },
  });
}
