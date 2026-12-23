import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import type {
  CreatedInvitationDto,
  WorkspaceDto,
} from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';
import { verifyEmails } from './utils/verify-emails';

/**
 * Tenant isolation + roles against the real database.
 * Alice owns a workspace; Bob is a stranger, then a MEMBER, then an ADMIN, then removed.
 * Requires: pnpm db:up + .env
 */
describe('Workspaces, roles & isolation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const run = randomUUID().slice(0, 8);
  const emails = {
    alice: `alice-${run}@synapse.test`,
    bob: `bob-${run}@synapse.test`,
    carol: `carol-${run}@synapse.test`,
  };
  const users: Record<string, { id: string; token: string }> = {};
  let aliceWs: string;
  let bobWs: string;

  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${users[who].token}` });
  const repoBody = (n: string) => ({
    githubRepoId: `${Date.now()}${n.length}`,
    owner: 'acme',
    name: `repo-${n}`,
    defaultBranch: 'main',
    visibility: 'PRIVATE',
  });

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);

    for (const [who, email] of Object.entries(emails)) {
      const res = await http()
        .post('/api/v1/auth/signup')
        .send({ email, password: 'e2e-password-123', name: who })
        .expect(201);
      await verifyEmails(app, [email]);
      const body = res.body as AuthResponseDto;
      users[who] = { id: body.user.id, token: body.accessToken };
    }

    const aliceList = await http()
      .get('/api/v1/workspaces')
      .set(as('alice'))
      .expect(200);
    aliceWs = (aliceList.body as WorkspaceDto[])[0].id;
    const bobList = await http()
      .get('/api/v1/workspaces')
      .set(as('bob'))
      .expect(200);
    bobWs = (bobList.body as WorkspaceDto[])[0].id;
  });

  afterAll(async () => {
    const all = await prisma.user.findMany({
      where: { email: { in: Object.values(emails) } },
      include: { memberships: true },
    });
    await prisma.workspace.deleteMany({
      where: {
        id: { in: all.flatMap((u) => u.memberships.map((m) => m.workspaceId)) },
      },
    });
    await prisma.user.deleteMany({
      where: { id: { in: all.map((u) => u.id) } },
    });
    await app.close();
  });

  it('every new user gets exactly one workspace, as OWNER', async () => {
    const res = await http()
      .get('/api/v1/workspaces')
      .set(as('alice'))
      .expect(200);
    const list = res.body as WorkspaceDto[];
    expect(list).toHaveLength(1);
    expect(list[0].role).toBe('OWNER');
  });

  it('a stranger gets 404 for everything in another workspace (existence not revealed)', async () => {
    const repo = await http()
      .post(`/api/v1/workspaces/${aliceWs}/repositories`)
      .set(as('alice'))
      .send({ ...repoBody('a1'), githubRepoId: '1001' })
      .expect(201);
    const repoId = (repo.body as { id: string }).id;

    await http()
      .get(`/api/v1/workspaces/${aliceWs}`)
      .set(as('bob'))
      .expect(404);
    await http()
      .get(`/api/v1/workspaces/${aliceWs}/members`)
      .set(as('bob'))
      .expect(404);
    await http()
      .get(`/api/v1/workspaces/${aliceWs}/repositories`)
      .set(as('bob'))
      .expect(404);
    await http()
      .get(`/api/v1/workspaces/${aliceWs}/repositories/${repoId}`)
      .set(as('bob'))
      .expect(404);
    await http()
      .post(`/api/v1/workspaces/${aliceWs}/repositories`)
      .set(as('bob'))
      .send({ ...repoBody('b1'), githubRepoId: '1002' })
      .expect(404);

    // Alice's repo id used inside Bob's own workspace → still 404
    await http()
      .get(`/api/v1/workspaces/${bobWs}/repositories/${repoId}`)
      .set(as('bob'))
      .expect(404);
    await http()
      .delete(`/api/v1/workspaces/${bobWs}/repositories/${repoId}`)
      .set(as('bob'))
      .expect(404);
  });

  it('invitation → MEMBER reads but cannot write → ADMIN can write → removed loses access', async () => {
    // Alice invites Bob as MEMBER
    const invite = await http()
      .post(`/api/v1/workspaces/${aliceWs}/invitations`)
      .set(as('alice'))
      .send({ email: emails.bob })
      .expect(201);
    const token =
      new URL((invite.body as CreatedInvitationDto).acceptUrl).searchParams.get(
        'token',
      ) ?? '';

    // Carol can't use Bob's link
    await http()
      .post('/api/v1/invitations/accept')
      .set(as('carol'))
      .send({ token })
      .expect(403);

    // Bob accepts; the same link can't be used twice
    await http()
      .post('/api/v1/invitations/accept')
      .set(as('bob'))
      .send({ token })
      .expect(200);
    await http()
      .post('/api/v1/invitations/accept')
      .set(as('bob'))
      .send({ token })
      .expect(410);

    // MEMBER: read yes, write no
    await http()
      .get(`/api/v1/workspaces/${aliceWs}/repositories`)
      .set(as('bob'))
      .expect(200);
    await http()
      .post(`/api/v1/workspaces/${aliceWs}/repositories`)
      .set(as('bob'))
      .send({ ...repoBody('b2'), githubRepoId: '1003' })
      .expect(403);
    await http()
      .post(`/api/v1/workspaces/${aliceWs}/invitations`)
      .set(as('bob'))
      .send({ email: emails.carol })
      .expect(403);
    await http()
      .delete(`/api/v1/workspaces/${aliceWs}`)
      .set(as('bob'))
      .expect(403);

    // Promote Bob to ADMIN → can connect repos, but can't touch the OWNER
    await http()
      .patch(`/api/v1/workspaces/${aliceWs}/members/${users.bob.id}`)
      .set(as('alice'))
      .send({ role: 'ADMIN' })
      .expect(200);
    await http()
      .post(`/api/v1/workspaces/${aliceWs}/repositories`)
      .set(as('bob'))
      .send({ ...repoBody('b3'), githubRepoId: '1004' })
      .expect(201);
    await http()
      .patch(`/api/v1/workspaces/${aliceWs}/members/${users.alice.id}`)
      .set(as('bob'))
      .send({ role: 'MEMBER' })
      .expect(403);
    await http()
      .delete(`/api/v1/workspaces/${aliceWs}`)
      .set(as('bob'))
      .expect(403);

    // The only OWNER can't leave
    await http()
      .delete(`/api/v1/workspaces/${aliceWs}/members/${users.alice.id}`)
      .set(as('alice'))
      .expect(409);

    // Alice removes Bob → Bob is a stranger again
    await http()
      .delete(`/api/v1/workspaces/${aliceWs}/members/${users.bob.id}`)
      .set(as('alice'))
      .expect(204);
    await http()
      .get(`/api/v1/workspaces/${aliceWs}`)
      .set(as('bob'))
      .expect(404);
  });

  it('only the OWNER can delete a workspace, and deletion removes its data', async () => {
    const created = await http()
      .post('/api/v1/workspaces')
      .set(as('alice'))
      .send({ name: 'Temp workspace' })
      .expect(201);
    const tempId = (created.body as WorkspaceDto).id;

    await http()
      .post(`/api/v1/workspaces/${tempId}/repositories`)
      .set(as('alice'))
      .send({ ...repoBody('t1'), githubRepoId: '1005' })
      .expect(201);
    await http()
      .delete(`/api/v1/workspaces/${tempId}`)
      .set(as('alice'))
      .expect(204);

    await http()
      .get(`/api/v1/workspaces/${tempId}`)
      .set(as('alice'))
      .expect(404);
    expect(
      await prisma.repository.count({ where: { workspaceId: tempId } }),
    ).toBe(0);
  });
});
