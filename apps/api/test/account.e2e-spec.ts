import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';

describe('Account deletion and admin numbers (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());

  const signup = async (email: string) => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({ email, password: 'e2e-password-123', name: 'acct' })
      .expect(201);
    const jwt = (res.body as AuthResponseDto).accessToken;
    const list = await http()
      .get('/api/v1/workspaces')
      .set({ Authorization: `Bearer ${jwt}` });
    return { jwt, ws: (list.body as WorkspaceDto[])[0].id };
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: {
        OR: [{ email: { contains: run } }, { email: 'admin-e2e@synapse.test' }],
      },
      include: { memberships: true },
    });
    await prisma.workspace.deleteMany({
      where: {
        id: {
          in: users.flatMap((u) => u.memberships.map((m) => m.workspaceId)),
        },
      },
    });
    await prisma.user.deleteMany({
      where: { id: { in: users.map((u) => u.id) } },
    });
    await app.close();
  });

  it('deletes the account and its solo workspace, then the token stops working', async () => {
    const { jwt, ws } = await signup(`solo-${run}@synapse.test`);
    await http()
      .delete('/api/v1/auth/me')
      .set({ Authorization: `Bearer ${jwt}` })
      .expect(204);
    expect(await prisma.workspace.findUnique({ where: { id: ws } })).toBeNull();
    expect(
      await prisma.user.findUnique({
        where: { email: `solo-${run}@synapse.test` },
      }),
    ).toBeNull();
    // The cookies are cleared; a copied access token finds no user.
    const after = await http()
      .get('/api/v1/auth/me')
      .set({ Authorization: `Bearer ${jwt}` });
    expect([401, 404]).toContain(after.status);
  });

  it('refuses while you own a workspace other people use', async () => {
    const owner = await signup(`owner-${run}@synapse.test`);
    const other = await signup(`member-${run}@synapse.test`);
    const otherUser = await prisma.user.findUniqueOrThrow({
      where: { email: `member-${run}@synapse.test` },
    });
    await prisma.membership.create({
      data: { workspaceId: owner.ws, userId: otherUser.id, role: 'MEMBER' },
    });
    const res = await http()
      .delete('/api/v1/auth/me')
      .set({ Authorization: `Bearer ${owner.jwt}` })
      .expect(409);
    expect((res.body as { message: string }).message).toContain(
      'which other people use',
    );
    // A plain member can leave: their own solo workspace goes, the shared one stays.
    await http()
      .delete('/api/v1/auth/me')
      .set({ Authorization: `Bearer ${other.jwt}` })
      .expect(204);
    expect(
      await prisma.workspace.findUnique({ where: { id: owner.ws } }),
    ).not.toBeNull();
  });

  it('admin numbers are for ADMIN_EMAILS only', async () => {
    const user = await signup(`notadmin-${run}@synapse.test`);
    await http()
      .get('/api/v1/admin/stats')
      .set({ Authorization: `Bearer ${user.jwt}` })
      .expect(403);
    const admin = await signup('admin-e2e@synapse.test');
    // Being on the list isn't enough until the email is proven.
    await http()
      .get('/api/v1/admin/stats')
      .set({ Authorization: `Bearer ${admin.jwt}` })
      .expect(403);
    await prisma.user.update({
      where: { email: 'admin-e2e@synapse.test' },
      data: { emailVerifiedAt: new Date() },
    });
    const res = await http()
      .get('/api/v1/admin/stats')
      .set({ Authorization: `Bearer ${admin.jwt}` })
      .expect(200);
    const body = res.body as {
      users: { total: number; day: number };
      plans: { trial: number };
    };
    expect(body.users.total).toBeGreaterThan(0);
    expect(body.users.day).toBeGreaterThan(0);
    expect(body.plans.trial).toBeGreaterThan(0);
    expect(res.body).toHaveProperty('publicPages.questions.total');
    expect(Array.isArray((res.body as { prFlags: unknown }).prFlags)).toBe(
      true,
    );

    // Warming public repos is admin-only; bad names are dropped, not scanned.
    await http()
      .post('/api/v1/admin/warm')
      .set({ Authorization: `Bearer ${user.jwt}` })
      .send({ repos: ['pallets/flask'] })
      .expect(403);
    const warm = await http()
      .post('/api/v1/admin/warm')
      .set({ Authorization: `Bearer ${admin.jwt}` })
      .send({ repos: ['not a repo', '../etc'] })
      .expect(200);
    expect(warm.body).toEqual([]);
  });
});
