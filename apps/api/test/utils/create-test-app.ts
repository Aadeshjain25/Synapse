import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';

/** Boots the real AppModule with the same HTTP setup as main.ts. Needs Postgres (pnpm db:up). */
export async function createTestApp(): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({
    rawBody: true,
  });
  configureApp(app, 'http://localhost:3000');
  await app.init();
  return app;
}

/** "synapse_at=abc; Path=/; HttpOnly" headers → { synapse_at: 'abc' } */
export function readCookies(
  setCookie: string | string[] | undefined,
): Record<string, string> {
  const headers = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  return Object.fromEntries(
    headers.map((header) => {
      const [pair] = header.split(';');
      const index = pair.indexOf('=');
      return [pair.slice(0, index), decodeURIComponent(pair.slice(index + 1))];
    }),
  );
}
