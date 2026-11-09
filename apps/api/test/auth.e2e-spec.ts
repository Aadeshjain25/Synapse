import { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type {
  AuthResponseDto,
  MeResponseDto,
} from '../src/modules/auth/dto/auth-response.dto';
import { createTestApp, readCookies } from './utils/create-test-app';

// Full auth flow against the real database. Requires: pnpm db:up + .env
describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const email = `e2e-${randomUUID()}@synapse.test`;
  const password = 'e2e-password-123';

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    // Clean up: the user's personal workspace, then the user (cascades sessions/memberships).
    const user = await prisma.user.findUnique({
      where: { email },
      include: { memberships: true },
    });
    if (user) {
      await prisma.workspace.deleteMany({
        where: { id: { in: user.memberships.map((m) => m.workspaceId) } },
      });
      await prisma.user.delete({ where: { id: user.id } });
    }
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('protects routes by default', async () => {
    await http().get('/api/v1/auth/me').expect(401);
    await http()
      .get(`/api/v1/workspaces/${randomUUID()}/repositories`)
      .expect(401);
  });

  it('full flow: signup → me → refresh → reuse rejected → logout → refresh rejected', async () => {
    // 1. Sign up → 201, both cookies set, no password in the response
    const signup = await http()
      .post('/api/v1/auth/signup')
      .send({ email: email.toUpperCase(), password, name: 'E2E User' })
      .expect(201);
    const signupBody = signup.body as AuthResponseDto;
    const cookies = readCookies(signup.headers['set-cookie']);

    expect(signupBody.user.email).toBe(email); // normalised to lower case
    expect(JSON.stringify(signupBody)).not.toContain('passwordHash');
    expect(cookies.synapse_at).toBeDefined();
    expect(cookies.synapse_rt).toBeDefined();
    expect(String(signup.headers['set-cookie'])).toContain('HttpOnly');

    // 2. /me with the access-token cookie → personal workspace as OWNER
    const me = await http()
      .get('/api/v1/auth/me')
      .set('Cookie', `synapse_at=${cookies.synapse_at}`)
      .expect(200);
    const meBody = me.body as MeResponseDto;
    expect(meBody.memberships).toHaveLength(1);
    expect(meBody.memberships[0].role).toBe('OWNER');

    // 3. /me with the Bearer header also works
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${signupBody.accessToken}`)
      .expect(200);

    // 4. Refresh → new refresh token (rotation)
    const refreshed = await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', `synapse_rt=${cookies.synapse_rt}`)
      .expect(200);
    const rotated = readCookies(refreshed.headers['set-cookie']);
    expect(rotated.synapse_rt).toBeDefined();
    expect(rotated.synapse_rt).not.toBe(cookies.synapse_rt);

    // 5. Old refresh token can't be used again
    await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', `synapse_rt=${cookies.synapse_rt}`)
      .expect(401);

    // 6. Logout → 204, then the current refresh token is dead too
    await http()
      .post('/api/v1/auth/logout')
      .set('Cookie', `synapse_rt=${rotated.synapse_rt}`)
      .expect(204);
    await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', `synapse_rt=${rotated.synapse_rt}`)
      .expect(401);
  });

  it('login: correct password → 200, wrong password → 401, duplicate signup → 409', async () => {
    await http()
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    await http()
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong-password' })
      .expect(401);
    await http()
      .post('/api/v1/auth/signup')
      .send({ email, password: 'another-password-1' })
      .expect(409);
  });

  it('validates input', async () => {
    await http()
      .post('/api/v1/auth/signup')
      .send({ email: 'not-an-email', password: 'short' })
      .expect(400);
  });

  it('a password sign-up must type its emailed code before connecting a repo', async () => {
    const other = `e2e-code-${randomUUID()}@synapse.test`;
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({ email: other, password })
      .expect(201);
    const token = (res.body as { accessToken: string }).accessToken;
    const auth = { Authorization: `Bearer ${token}` };
    const me = await http().get('/api/v1/auth/me').set(auth).expect(200);
    expect((me.body as { emailVerified: boolean }).emailVerified).toBe(false);
    const ws = (me.body as { memberships: { workspaceId: string }[] })
      .memberships[0].workspaceId;

    const blocked = await http()
      .post(`/api/v1/workspaces/${ws}/repositories`)
      .set(auth)
      .send({ fullName: 'acme/api', provider: 'GITHUB' })
      .expect(403);
    expect(JSON.stringify(blocked.body)).toContain('email_not_verified');

    // The code itself is only ever emailed; put a known one in place.
    await prisma.user.update({
      where: { email: other },
      data: {
        emailCodeHash: createHash('sha256')
          .update('verify:424242')
          .digest('hex'),
        emailCodeExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    await http()
      .post('/api/v1/auth/verify-email')
      .set(auth)
      .send({ code: '000000' })
      .expect(400);
    await http()
      .post('/api/v1/auth/verify-email')
      .set(auth)
      .send({ code: '424 242' })
      .expect(204);
    const after = await http().get('/api/v1/auth/me').set(auth).expect(200);
    expect((after.body as { emailVerified: boolean }).emailVerified).toBe(true);

    await prisma.workspace.delete({ where: { id: ws } });
    await prisma.user.delete({ where: { email: other } });
  });

  it('refuses throwaway inboxes', async () => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({ email: `x-${randomUUID()}@mailinator.com`, password })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('disposable_email');
  });
});
