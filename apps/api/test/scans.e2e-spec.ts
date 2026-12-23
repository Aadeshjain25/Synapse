import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import type { RepositoryEntity } from '../src/modules/repositories/entities/repository.entity';
import type { ScanDto } from '../src/modules/scans/dto/scan.dto';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';
import { verifyEmails } from './utils/verify-emails';

/**
 * "Scan now" against the real database. Jobs are disabled in tests, so scans
 * stay QUEUED: this checks creation, deduplication and tenant isolation.
 */
describe('Scans (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const run = randomUUID().slice(0, 8);
  const emails = {
    alice: `scan-alice-${run}@synapse.test`,
    bob: `scan-bob-${run}@synapse.test`,
  };
  const users: Record<string, { token: string; ws: string }> = {};
  let repoId: string;

  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${users[who].token}` });
  const scansUrl = (who: string, repository = repoId) =>
    `/api/v1/workspaces/${users[who].ws}/repositories/${repository}/scans`;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);

    for (const [who, email] of Object.entries(emails)) {
      const res = await http()
        .post('/api/v1/auth/signup')
        .send({ email, password: 'e2e-password-123', name: who })
        .expect(201);
      await verifyEmails(app, [email]);
      const token = (res.body as AuthResponseDto).accessToken;
      const list = await http()
        .get('/api/v1/workspaces')
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);
      users[who] = { token, ws: (list.body as WorkspaceDto[])[0].id };
    }

    const repo = await http()
      .post(`/api/v1/workspaces/${users.alice.ws}/repositories`)
      .set(as('alice'))
      .send({
        githubRepoId: `${Date.now()}`,
        owner: 'acme',
        name: `scan-repo-${run}`,
        defaultBranch: 'main',
        visibility: 'PRIVATE',
      })
      .expect(201);
    repoId = (repo.body as RepositoryEntity).id;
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

  it('POST queues a scan of the default branch', async () => {
    const res = await http()
      .post(scansUrl('alice'))
      .set(as('alice'))
      .expect(201);
    const scan = res.body as ScanDto;
    expect(scan.status).toBe('QUEUED');
    expect(scan.branch).toBe('main');
    expect(scan.trigger).toBe('MANUAL');
  });

  it('a second click returns the same pending scan', async () => {
    const first = await http()
      .get(scansUrl('alice'))
      .set(as('alice'))
      .expect(200);
    const again = await http()
      .post(scansUrl('alice'))
      .set(as('alice'))
      .expect(201);
    expect((again.body as ScanDto).id).toBe((first.body as ScanDto[])[0].id);
    expect(first.body).toHaveLength(1);
  });

  it('GET one scan by id', async () => {
    const list = await http()
      .get(scansUrl('alice'))
      .set(as('alice'))
      .expect(200);
    const id = (list.body as ScanDto[])[0].id;
    await http()
      .get(`${scansUrl('alice')}/${id}`)
      .set(as('alice'))
      .expect(200);
  });

  it("another workspace can't see or start scans of Alice's repo (404)", async () => {
    await http().post(scansUrl('bob')).set(as('bob')).expect(404);
    await http().get(scansUrl('bob')).set(as('bob')).expect(404);
  });

  it('unknown repository → 404', async () => {
    await http()
      .post(scansUrl('alice', randomUUID()))
      .set(as('alice'))
      .expect(404);
  });
});
