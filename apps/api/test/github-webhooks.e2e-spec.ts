import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import type { GithubConfig } from '../src/config/github.config';
import { PrismaService } from '../src/core/database/prisma.service';
import { createTestApp } from './utils/create-test-app';

/**
 * Webhook receiver against the real database. Needs the GitHub App settings in
 * .env (skipped otherwise). No call to GitHub is made.
 */
describe('GitHub webhooks (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let github: GithubConfig;
  const deliveryId = randomUUID();

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    github = app.get(ConfigService).getOrThrow<GithubConfig>('github');
  });

  afterAll(async () => {
    await prisma.githubWebhookDelivery.deleteMany({
      where: { id: deliveryId },
    });
    await app.close();
  });

  const body = JSON.stringify({
    action: 'deleted',
    installation: { id: 1 }, // not linked to any workspace → ignored
  });
  const sign = (payload: string) =>
    'sha256=' +
    createHmac('sha256', github.webhookSecret).update(payload).digest('hex');
  const send = (signature: string) =>
    request(app.getHttpServer())
      .post('/api/v1/github/webhooks')
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', 'installation')
      .set('X-GitHub-Delivery', deliveryId)
      .set('X-Hub-Signature-256', signature)
      .send(body);

  it('rejects a bad signature, accepts a valid one, and ignores a redelivery', async () => {
    if (!github.enabled) {
      console.warn('GitHub App not configured in .env — skipping webhook e2e.');
      return;
    }

    await send('sha256=' + '0'.repeat(64)).expect(401);

    const first = await send(sign(body)).expect(200);
    expect(first.body).toEqual({ result: 'ignored' });

    const again = await send(sign(body)).expect(200);
    expect(again.body).toEqual({ result: 'duplicate' });
  });
});
