import { INestApplication } from '@nestjs/common';
import type { Repository } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import type {
  ApiTokenDto,
  CreatedApiTokenDto,
} from '../src/modules/mcp/api-tokens.dto';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';
import { scanMiniRepo } from './utils/mini-repo';

interface RpcResult {
  jsonrpc: string;
  id: number;
  result?: {
    content?: { type: string; text: string }[];
    isError?: boolean;
    tools?: { name: string; inputSchema: unknown }[];
    protocolVersion?: string;
    serverInfo?: { name: string };
    capabilities?: unknown;
  };
  error?: { code: number; message: string };
}

/** Tokens for AI agents + the MCP server, over a real scanned mini repo. */
describe('MCP server (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const emails = {
    owner: `mcp-${run}@synapse.test`,
    other: `mcp-other-${run}@synapse.test`,
  };
  const users: Record<string, { jwt: string; ws: string }> = {};
  let repository: Repository;
  let token: string;
  let tokenId: string;

  const http = () => request(app.getHttpServer());
  const rpc = (method: string, params: unknown = {}, id = 1, bearer = token) =>
    http()
      .post('/api/v1/mcp')
      .set({ Authorization: `Bearer ${bearer}` })
      .send({ jsonrpc: '2.0', id, method, params });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await rpc('tools/call', { name, arguments: args }).expect(200);
    const body = res.body as RpcResult;
    return {
      text: body.result?.content?.[0]?.text ?? '',
      isError: body.result?.isError,
    };
  };

  const sources: Record<string, string> = {
    'src/auth/token.service.ts': [
      'export class TokenService {',
      '  rotateRefreshToken(id: string) {',
      '    return this.hashToken(id);',
      '  }',
      '  hashToken(value: string) {',
      '    return value.split("").reverse().join("");',
      '  }',
      '  legacyRotate() {',
      '    return 1;',
      '  }',
      '}',
    ].join('\n'),
    'src/auth/auth.controller.ts': [
      "import { TokenService } from './token.service';",
      'export class AuthController {',
      '  constructor(private readonly tokens: TokenService) {}',
      '  refresh(id: string) {',
      '    return this.tokens.rotateRefreshToken(id);',
      '  }',
      '}',
    ].join('\n'),
    'src/auth/token.service.spec.ts': [
      "import { TokenService } from './token.service';",
      "it('rotates', () => new TokenService().rotateRefreshToken('a'));",
    ].join('\n'),
    'src/billing/invoice.ts': 'export function createInvoice() { return 1; }',
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    for (const [who, email] of Object.entries(emails)) {
      const res = await http()
        .post('/api/v1/auth/signup')
        .send({ email, password: 'e2e-password-123', name: who })
        .expect(201);
      const jwt = (res.body as AuthResponseDto).accessToken;
      const list = await http()
        .get('/api/v1/workspaces')
        .set({ Authorization: `Bearer ${jwt}` });
      users[who] = { jwt, ws: (list.body as WorkspaceDto[])[0].id };
    }
    repository = await prisma.repository.create({
      data: {
        workspaceId: users.owner.ws,
        githubRepoId: randomUUID(),
        owner: 'acme',
        name: 'shop',
        fullName: 'acme/shop',
        defaultBranch: 'main',
        visibility: 'PRIVATE',
      },
    });
    await scanMiniRepo(app, repository, sources);
    const pr = await prisma.pullRequest.create({
      data: {
        repositoryId: repository.id,
        number: 12,
        title: 'Rotate refresh tokens',
        state: 'MERGED',
        authorLogin: 'riya',
        githubCreatedAt: new Date('2026-03-01'),
        mergedAt: new Date('2026-03-02'),
        htmlUrl: 'https://github.com/acme/shop/pull/12',
        files: {
          create: {
            repositoryId: repository.id,
            path: 'src/auth/token.service.ts',
            status: 'modified',
          },
        },
      },
    });
    await prisma.decision.create({
      data: {
        repositoryId: repository.id,
        pullRequestId: pr.id,
        source: 'PULL_REQUEST',
        status: 'CONFIRMED',
        summary: 'Rotate refresh tokens on every use',
        rationale: 'A stolen refresh token stops working after one use.',
        sourceUrl: pr.htmlUrl,
        links: {
          create: {
            path: 'src/auth/token.service.ts',
            startLine: 2,
            endLine: 4,
          },
        },
      },
    });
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

  describe('tokens', () => {
    it('creates a token shown once; lists it without the secret', async () => {
      const created = await http()
        .post(`/api/v1/workspaces/${users.owner.ws}/api-tokens`)
        .set({ Authorization: `Bearer ${users.owner.jwt}` })
        .send({ name: 'Claude Code' })
        .expect(201);
      const body = created.body as CreatedApiTokenDto;
      expect(body.token).toMatch(/^syn_[A-Za-z0-9_-]{30,}$/);
      expect(body.prefix).toBe(body.token.slice(0, 8));
      token = body.token;
      tokenId = body.id;

      const list = await http()
        .get(`/api/v1/workspaces/${users.owner.ws}/api-tokens`)
        .set({ Authorization: `Bearer ${users.owner.jwt}` })
        .expect(200);
      const tokens = list.body as ApiTokenDto[];
      expect(tokens).toHaveLength(1);
      expect(tokens[0]).not.toHaveProperty('token');
      expect(tokens[0]).not.toHaveProperty('tokenHash');
      const row = await prisma.apiToken.findUniqueOrThrow({
        where: { id: tokenId },
      });
      expect(row.tokenHash).not.toContain(token);
    });

    it("can't be created in someone else's workspace", async () => {
      await http()
        .post(`/api/v1/workspaces/${users.owner.ws}/api-tokens`)
        .set({ Authorization: `Bearer ${users.other.jwt}` })
        .send({ name: 'nope' })
        .expect(404);
    });
  });

  describe('protocol', () => {
    it('rejects a missing or wrong token with 401', async () => {
      const res = await http()
        .post('/api/v1/mcp')
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
        .expect(401);
      expect(res.headers['www-authenticate']).toContain('Bearer');
      await rpc('ping', {}, 1, 'syn_not-a-real-token').expect(401);
    });

    it('initialize → capabilities, server info and a supported protocol version', async () => {
      const res = await rpc('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'claude-code', version: '1' },
      }).expect(200);
      const body = res.body as RpcResult;
      expect(body).toMatchObject({
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'synapse' },
          capabilities: { tools: { listChanged: false } },
        },
      });
    });

    it('acknowledges notifications with 202 and no body', async () => {
      await http()
        .post('/api/v1/mcp')
        .set({ Authorization: `Bearer ${token}` })
        .send({ jsonrpc: '2.0', method: 'notifications/initialized' })
        .expect(202);
    });

    it('lists the tools with input schemas', async () => {
      const res = await rpc('tools/list').expect(200);
      const tools = (res.body as RpcResult).result?.tools ?? [];
      expect(tools.map((t) => t.name)).toEqual([
        'plan_change',
        'why',
        'blast_radius',
        'find_existing',
        'list_repositories',
      ]);
      expect(tools[0].inputSchema).toMatchObject({ required: ['task'] });
    });

    it('answers batches, unknown methods and GET correctly', async () => {
      const res = await http()
        .post('/api/v1/mcp')
        .set({ Authorization: `Bearer ${token}` })
        .send([
          { jsonrpc: '2.0', id: 1, method: 'ping' },
          { jsonrpc: '2.0', id: 2, method: 'nope' },
        ])
        .expect(200);
      expect(res.body).toEqual([
        { jsonrpc: '2.0', id: 1, result: {} },
        {
          jsonrpc: '2.0',
          id: 2,
          error: { code: -32601, message: 'Method "nope" not found.' },
        },
      ]);
      await http()
        .get('/api/v1/mcp')
        .set({ Authorization: `Bearer ${token}` })
        .expect(405);
    });
  });

  describe('tools', () => {
    it('plan_change: files and lines to touch, reuse, guardrails, tests, steps', async () => {
      const { text, isError } = await call('plan_change', {
        task: 'Add rate limiting to the refresh token endpoint',
      });
      expect(isError).toBe(false);
      expect(text).toContain(
        '# Plan: Add rate limiting to the refresh token endpoint',
      );
      expect(text).toContain('Repository acme/shop');
      expect(text).toMatch(/1\. src\/auth\/token\.service\.ts/);
      expect(text).toContain('src/auth/auth.controller.ts');
      expect(text).toContain('TokenService.rotateRefreshToken L2–4');
      expect(text).toContain(
        'why: "Rotate refresh tokens on every use" L2–4 (PR #12) [confirmed]',
      );
      expect(text).toContain('## Reuse before writing new code');
      expect(text).toContain('Keep: "Rotate refresh tokens on every use"');
      expect(text).toContain('unused code (TokenService.legacyRotate)');
      expect(text).toContain('- src/auth/token.service.spec.ts');
      expect(text).toContain('## Suggested steps');
      expect(text).not.toContain('src/billing/invoice.ts');
    });

    it('why: the decision behind a line, the function there, who knows it', async () => {
      const { text } = await call('why', {
        path: 'src/auth/token.service.ts',
        line: 3,
      });
      expect(text).toContain(
        'Line 3 is in TokenService.rotateRefreshToken (L2–4',
      );
      expect(text).toContain(
        '- Rotate refresh tokens on every use (L2–4) · PR #12 · confirmed',
      );
      expect(text).toContain(
        'A stolen refresh token stops working after one use.',
      );
      expect(text).toContain('Who knows this code: riya (1 PRs)');
    });

    it('blast_radius: callers of a function, importers and tests', async () => {
      const { text } = await call('blast_radius', {
        path: 'src/auth/token.service.ts',
        symbol: 'rotateRefreshToken',
      });
      expect(text).toContain('call site');
      expect(text).toContain('src/auth/auth.controller.ts');
      expect(text).toContain(
        'AuthController.refresh → TokenService.rotateRefreshToken',
      );
    });

    it('find_existing: reuse instead of writing a new helper', async () => {
      const { text } = await call('find_existing', { query: 'hash token' });
      expect(text).toContain(
        'TokenService.hashToken (method) in src/auth/token.service.ts:5',
      );
    });

    it('list_repositories and helpful errors', async () => {
      expect((await call('list_repositories', {})).text).toContain('acme/shop');
      const missing = await call('why', { path: 'src/nope.ts' });
      expect(missing.isError).toBe(true);
      expect(missing.text).toContain("isn't in the latest scan");
      const badRepo = await call('plan_change', {
        task: 'x',
        repository: 'acme/other',
      });
      expect(badRepo.isError).toBe(true);
      expect(badRepo.text).toContain('Available: acme/shop');
    });
  });

  it('a token only sees its own workspace, and stops working when revoked', async () => {
    const other = await http()
      .post(`/api/v1/workspaces/${users.other.ws}/api-tokens`)
      .set({ Authorization: `Bearer ${users.other.jwt}` })
      .send({ name: 'other' })
      .expect(201);
    const otherToken = (other.body as CreatedApiTokenDto).token;
    const res = await rpc(
      'tools/call',
      { name: 'list_repositories', arguments: {} },
      1,
      otherToken,
    ).expect(200);
    expect((res.body as RpcResult).result?.content?.[0].text).toContain(
      'No repositories are connected',
    );

    await http()
      .delete(`/api/v1/workspaces/${users.owner.ws}/api-tokens/${tokenId}`)
      .set({ Authorization: `Bearer ${users.owner.jwt}` })
      .expect(204);
    await rpc('ping').expect(401);
  });
});
