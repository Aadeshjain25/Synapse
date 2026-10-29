import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import type { HealthReport } from '../src/modules/health/health.service';
import { createTestApp } from './utils/create-test-app';

// Requires PostgreSQL running (pnpm db:up) and a complete .env
describe('Health (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health → 200 with database up (public route)', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);
    const body = response.body as HealthReport;

    expect(body.status).toBe('ok');
    expect(body.checks.database).toBe('up');
  });

  it('GET /api/v1/health/live → 200 without a database check', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .expect(200);
    expect(response.body).toMatchObject({ status: 'ok' });
  });
});
