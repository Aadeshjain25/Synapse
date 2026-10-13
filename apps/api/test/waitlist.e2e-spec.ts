import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import { createTestApp } from './utils/create-test-app';

// Requires: pnpm db:up + migrations applied (pnpm db:migrate)
describe('Waitlist (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const email = `waitlist-${randomUUID()}@synapse.test`;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.waitlistEntry.deleteMany({ where: { email } });
    await app.close();
  });

  it('is public, idempotent, and stores the lower-cased email', async () => {
    const server = app.getHttpServer();

    await request(server)
      .post('/api/v1/waitlist')
      .send({ email: email.toUpperCase(), company: 'Acme', source: 'e2e' })
      .expect(200, { ok: true });

    await request(server)
      .post('/api/v1/waitlist')
      .send({ email, teamSize: '11-50' })
      .expect(200, { ok: true });

    const entry = await prisma.waitlistEntry.findUnique({ where: { email } });
    expect(entry).toMatchObject({
      email,
      company: 'Acme',
      teamSize: '11-50',
      source: 'e2e',
    });
  });

  it('rejects invalid input', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/waitlist')
      .send({ email: 'not-an-email', teamSize: 'lots' })
      .expect(400);
  });
});
