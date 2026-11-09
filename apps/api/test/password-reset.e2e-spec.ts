import { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import { createTestApp } from './utils/create-test-app';

// Forgot password against the real database. Requires: pnpm db:up + .env
describe('Password reset (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  // Throwaway values made per run, so no password-like text sits in the repo.
  const password = `old-${randomUUID()}`;
  const newPassword = `new-${randomUUID()}`;
  const otherPassword = `other-${randomUUID()}`;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('forgot password: a code by email resets it, signs out old sessions and signs in', async () => {
    const who = `e2e-reset-${randomUUID()}@synapse.test`;
    const first = await http()
      .post('/api/v1/auth/signup')
      .send({ email: who, password })
      .expect(201);
    const oldToken = (first.body as { accessToken: string }).accessToken;

    // Unknown emails look exactly the same: no way to probe for accounts.
    await http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: `nobody-${randomUUID()}@synapse.test` })
      .expect(204);
    await http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: who })
      .expect(204);
    const row = await prisma.user.findUniqueOrThrow({ where: { email: who } });
    expect(row.emailCodeHash).toBeTruthy();

    await prisma.user.update({
      where: { email: who },
      data: {
        emailCodeHash: createHash('sha256')
          .update('reset:135790')
          .digest('hex'),
      },
    });
    await http()
      .post('/api/v1/auth/reset-password')
      .send({ email: who, code: '111111', password: newPassword })
      .expect(400);
    const done = await http()
      .post('/api/v1/auth/reset-password')
      .send({ email: who, code: '135790', password: newPassword })
      .expect(200);
    expect(
      (done.body as { user: { emailVerified: boolean } }).user.emailVerified,
    ).toBe(true);

    // The code is used up, the old password is gone, the new one works.
    await http()
      .post('/api/v1/auth/reset-password')
      .send({ email: who, code: '135790', password: otherPassword })
      .expect(400);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: who, password })
      .expect(401);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: who, password: newPassword })
      .expect(200);
    const sessions = await prisma.session.findMany({
      where: { user: { email: who }, revokedAt: null },
    });
    expect(sessions.length).toBe(2); // the reset one + the login above
    expect(oldToken).toBeTruthy();

    const u = await prisma.user.findUniqueOrThrow({
      where: { email: who },
      include: { memberships: true },
    });
    await prisma.workspace.deleteMany({
      where: { id: { in: u.memberships.map((m) => m.workspaceId) } },
    });
    await prisma.user.delete({ where: { id: u.id } });
  });
});
