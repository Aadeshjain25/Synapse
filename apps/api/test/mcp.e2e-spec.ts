import { INestApplication } from '@nestjs/common';
import type { Repository } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import {
  GithubApiError,
  GithubApiService,
} from '../src/modules/github/github-api.service';
import { McpToolsService } from '../src/modules/mcp/mcp-tools.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import type {
  ApiTokenDto,
  CreatedApiTokenDto,
} from '../src/modules/mcp/api-tokens.dto';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';
import { scanMiniRepo } from './utils/mini-repo';
import { verifyEmails } from './utils/verify-emails';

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

  /** The agent's HEAD: two commits after the scan, token.service.ts edited. */
  const HEAD = 'e'.repeat(40);
  const atHead: Record<string, string> = {
    'src/auth/token.service.ts': [
      '// Tokens are hashed before they are stored.',
      'export class TokenService {',
      '  rotateRefreshToken(id: string) {',
      '    return this.hashToken(id);',
      '  }',
      '  hashToken(value: string, pepper = "") {',
      '    return (pepper + value).split("").reverse().join("");',
      '  }',
      '}',
    ].join('\n'),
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
    'src/billing/totals.ts': [
      'export function sumTotals(lines: { price: number; qty: number }[]) {',
      '  let total = 0;',
      '  for (const line of lines) {',
      '    total += line.price * line.qty;',
      '  }',
      '  return Math.round(total * 100) / 100;',
      '}',
    ].join('\n'),
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    for (const [who, email] of Object.entries(emails)) {
      const res = await http()
        .post('/api/v1/auth/signup')
        .send({ email, password: 'e2e-password-123', name: who })
        .expect(201);
      await verifyEmails(app, [email]);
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
    // Source code and commits are read live from GitHub: stub the API.
    const installation = await prisma.githubInstallation.create({
      data: {
        workspaceId: users.owner.ws,
        installationId: `mcp-${run}`,
        accountLogin: 'acme',
        accountType: 'Organization',
      },
    });
    repository = await prisma.repository.update({
      where: { id: repository.id },
      data: { installationId: installation.id },
    });
    const github = app.get(GithubApiService);
    jest
      .spyOn(github, 'getForInstallation')
      .mockImplementation((_id: string, path: string) => {
        const file = /\/contents\/(.+)\?ref=(\w+)/.exec(path);
        if (file) {
          const name = decodeURIComponent(file[1]);
          const text =
            file[2] === HEAD ? (atHead[name] ?? sources[name]) : sources[name];
          return Promise.resolve({
            encoding: 'base64',
            content: Buffer.from(text ?? '').toString('base64'),
          });
        }
        if (path.includes('/commits?path=')) {
          return Promise.resolve([
            {
              sha: 'b'.repeat(40),
              commit: {
                message: 'Merge pull request #3 from acme/x',
                author: { name: 'Riya', date: '2026-02-01T00:00:00Z' },
              },
              author: { login: 'riya' },
            },
            {
              sha: 'a'.repeat(40),
              commit: {
                message:
                  'Add invoice creation\n\nInvoices start at 1 so accounting can number them.',
                author: { name: 'Riya', date: '2026-01-15T00:00:00Z' },
              },
              author: { login: 'riya' },
            },
          ]);
        }
        return Promise.reject(new Error(`unexpected GitHub call ${path}`));
      });
    jest.spyOn(github, 'getBranchHeadSha').mockResolvedValue('c'.repeat(40));
    jest
      .spyOn(github, 'compareCommits')
      .mockImplementation(
        (_id: string, _o: string, _r: string, _base: string, head: string) =>
          head === HEAD
            ? Promise.resolve({
                status: 'ahead',
                aheadBy: 2,
                behindBy: 0,
                files: ['src/auth/token.service.ts'],
              })
            : Promise.reject(new GithubApiError(404, 'No commit found')),
      );
    jest.spyOn(github, 'graphqlForInstallation').mockResolvedValue({
      repository: {
        object: {
          blame: {
            ranges: [
              {
                startingLine: 1,
                endingLine: 11,
                commit: {
                  oid: 'd'.repeat(40),
                  messageHeadline: 'Reverse tokens before hashing',
                  messageBody:
                    'Keeps old sessions valid during the migration.\n\nCo-Authored-By: Bot <bot@example.com>',
                  committedDate: '2026-01-10T00:00:00Z',
                  author: { name: 'Riya', user: { login: 'riya' } },
                  associatedPullRequests: { nodes: [] },
                },
              },
            ],
          },
        },
      },
    });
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
    // A PR that edited most of the file: not the reason for any one line.
    const broadPr = await prisma.pullRequest.create({
      data: {
        repositoryId: repository.id,
        number: 36,
        title: 'MCP server for Claude Code and Cursor',
        state: 'MERGED',
        authorLogin: 'riya',
        githubCreatedAt: new Date('2026-04-01'),
        mergedAt: new Date('2026-04-02'),
      },
    });
    await prisma.decision.create({
      data: {
        repositoryId: repository.id,
        pullRequestId: broadPr.id,
        source: 'PULL_REQUEST',
        status: 'CANDIDATE',
        summary: 'MCP server for Claude Code and Cursor',
        links: {
          create: {
            path: 'src/auth/token.service.ts',
            startLine: 1,
            endLine: 60,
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
        'read_code',
        'why',
        'blast_radius',
        'find_existing',
        'tests_for',
        'repo_map',
        'show_pattern',
        'check_change',
        'review_change',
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
        detail: 'full',
      });
      expect(isError).toBe(false);
      expect(text).toContain(
        '# Plan: Add rate limiting to the refresh token endpoint',
      );
      expect(text).toContain('Repository acme/shop');
      // The endpoint first, then the helper it calls.
      expect(text).toContain('1. src/auth/auth.controller.ts  ← entry point');
      expect(text).toMatch(/2\. src\/auth\/token\.service\.ts/);
      expect(text).toContain('TokenService.rotateRefreshToken L2–4');
      // Key functions in full, with callers, so the agent needn't open files.
      expect(text).toContain('2  rotateRefreshToken(id: string) {');
      expect(text).toContain('3    return this.hashToken(id);');
      expect(text).toContain(
        'callers (update them if the signature changes): src/auth/auth.controller.ts:5',
      );
      expect(text).toContain('## Tests to run (only these)');
      expect(text).toContain('This brief is complete for starting the task');
      expect(text).toContain(
        'why: "Rotate refresh tokens on every use" L2–4 (PR #12) [confirmed]',
      );
      expect(text).toContain('## Reuse before writing new code');
      expect(text).toContain('Keep: "Rotate refresh tokens on every use"');
      expect(text).toContain('unused code (TokenService.legacyRotate)');
      expect(text).toContain('- src/auth/token.service.spec.ts');
      expect(text).toContain('## Suggested steps');
      expect(text).not.toContain('src/billing/invoice.ts');
      expect(text).not.toContain('MCP server');
    });

    it('plan_change on an edit task: a short map, no code bodies, unit tests only', async () => {
      const { text, isError } = await call('plan_change', {
        task: 'Add rate limiting to the refresh token endpoint',
      });
      expect(isError).toBe(false);
      expect(text).toContain(
        '# Edit map: Add rate limiting to the refresh token endpoint',
      );
      expect(text).toContain('1. src/auth/auth.controller.ts  ← entry point');
      expect(text).toContain('TokenService.rotateRefreshToken L2–4');
      expect(text).toContain('callers: src/auth/auth.controller.ts:5');
      // Where to go, not the code itself: the agent opens those lines.
      expect(text).not.toContain('3    return this.hashToken(id);');
      expect(text).not.toContain('## Reuse before writing new code');
      expect(text).toContain('- src/auth/token.service.spec.ts');
      expect(text).toContain('Keep: "Rotate refresh tokens on every use"');
      expect(text.length).toBeLessThan(1500);
    });

    it('plan_change on a planning task keeps the full brief', async () => {
      const { text } = await call('plan_change', {
        task: 'Plan how to add rate limiting to the refresh token endpoint',
      });
      expect(text).toContain('# Plan: Plan how to add rate limiting');
      expect(text).toContain('3    return this.hashToken(id);');
    });

    it('why: the decision behind a line, the function there, who knows it', async () => {
      const { text } = await call('why', {
        path: 'src/auth/token.service.ts',
        line: 3,
      });
      expect(text).toContain(
        'Line 3 is in TokenService.rotateRefreshToken (L2–4',
      );
      // Each decision carries the month it was made.
      expect(text).toMatch(
        /- Rotate refresh tokens on every use \(L2–4\) · PR #12 · [A-Z][a-z]{2,3} \d{4} · confirmed/,
      );
      expect(text).toContain(
        'A stolen refresh token stops working after one use.',
      );
      expect(text).toContain('Who knows this code: riya (1 PR)');
      // git blame: the commit message behind the line, trailers dropped.
      expect(text).toContain('## Commit that last changed line 3');
      expect(text).toContain(
        '## PRs that changed most of this file (not specific to any line)\n- PR #36 MCP server for Claude Code and Cursor (L1–60)',
      );
      expect(text.indexOf('MCP server')).toBeGreaterThan(
        text.indexOf('## PRs that changed most'),
      );
      expect(text).toContain(
        '- ddddddd 2026-01-10 riya: Reverse tokens before hashing',
      );
      expect(text).toContain('Keeps old sessions valid during the migration.');
      expect(text).not.toContain('Co-Authored-By');
    });

    it('why: falls back to commit messages when no PR explains a file', async () => {
      const { text } = await call('why', { path: 'src/billing/invoice.ts' });
      expect(text).toContain('## Latest commits to this file');
      expect(text).toContain('- aaaaaaa 2026-01-15 riya: Add invoice creation');
      expect(text).toContain(
        'Invoices start at 1 so accounting can number them.',
      );
      expect(text).not.toContain('Merge pull request');
      expect(text).not.toContain('No recorded decisions');
    });

    it('read_code: a file outline, then one function with numbered lines', async () => {
      const outline = await call('read_code', {
        path: 'src/auth/token.service.ts',
      });
      expect(outline.text).toContain('# src/auth/token.service.ts · outline');
      expect(outline.text).toContain('L1-11  export class TokenService');
      expect(outline.text).toContain(
        '  L5-7  hashToken(value: string)  · used by 1',
      );

      const fn = await call('read_code', {
        path: 'src/auth/token.service.ts',
        symbol: 'hashToken',
      });
      expect(fn.text.split('\n\nSynapse scan')[0]).toBe(
        [
          '# TokenService.hashToken · src/auth/token.service.ts L5–7 · method · used by 1',
          '5  hashToken(value: string) {',
          '6    return value.split("").reverse().join("");',
          '7  }',
        ].join('\n'),
      );

      const missing = await call('read_code', {
        path: 'src/auth/token.service.ts',
        symbol: 'nope',
      });
      expect(missing.text).toContain('No declaration named "nope"');
      expect(missing.text).toContain('rotateRefreshToken(id: string)');
    });

    it('tests_for: only the tests that cover the changed files', async () => {
      const { text } = await call('tests_for', {
        paths: ['src/auth/token.service.ts', 'src/new-file.ts'],
      });
      expect(text).toContain('Not in the last scan');
      expect(text).toContain('src/new-file.ts');
      expect(text).toContain('Direct (test the file itself):');
      expect(text).toContain('- src/auth/token.service.spec.ts');
      expect(text).toContain('npx jest src/auth/token.service.spec.ts');
    });

    it('blast_radius: callers of a function, importers and tests', async () => {
      const { text } = await call('blast_radius', {
        path: 'src/auth/token.service.ts',
        symbol: 'rotateRefreshToken',
      });
      expect(text).toContain('call site');
      expect(text).toContain('src/auth/auth.controller.ts');
      expect(text).toContain(
        'L5 in AuthController.refresh → TokenService.rotateRefreshToken: return this.tokens.rotateRefreshToken(id);',
      );
    });

    it('find_existing: reuse instead of writing a new helper', async () => {
      const { text } = await call('find_existing', { query: 'hash token' });
      expect(text).toContain(
        'TokenService.hashToken (method) in src/auth/token.service.ts:5',
      );
    });

    it('repo_map: areas, most used code, tests', async () => {
      const { text } = await call('repo_map', {});
      expect(text).toContain('# Map of acme/shop (scan ccccccc): 5 files');
      expect(text).toContain('## Areas');
      expect(text).toContain('- src/  4 files');
      expect(text).toContain('## Tests: 1 file · *.spec.* next to code (1)');
    });

    it('show_pattern: a real example and how it is used', async () => {
      const { text } = await call('show_pattern', { query: 'hash token' });
      expect(text).toContain(
        'Best example: TokenService.hashToken (method, used by 1) in src/auth/token.service.ts',
      );
      expect(text).toContain('5  hashToken(value: string) {');
      expect(text).toContain(
        '- src/auth/token.service.ts in TokenService.rotateRefreshToken:',
      );
      expect(text).toContain('3      return this.hashToken(id);');
      const none = await call('show_pattern', {
        query: 'send push notification',
      });
      expect(none.text).toContain('No existing code in acme/shop matches');
    });

    it('check_change: callers of a changed signature, decisions, duplicates, loops, tests', async () => {
      const diff = [
        'diff --git a/src/auth/token.service.ts b/src/auth/token.service.ts',
        '--- a/src/auth/token.service.ts',
        '+++ b/src/auth/token.service.ts',
        '@@ -1,4 +1,4 @@',
        ' export class TokenService {',
        '-  rotateRefreshToken(id: string) {',
        '+  rotateRefreshToken(id: string, family: string) {',
        '     return this.hashToken(id);',
        '   }',
        'diff --git a/src/billing/report.ts b/src/billing/report.ts',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/src/billing/report.ts',
        '@@ -0,0 +1,14 @@',
        '+export function addUp(items: { price: number; qty: number }[]) {',
        '+  let sum = 0;',
        '+  for (const item of items) {',
        '+    sum += item.price * item.qty;',
        '+  }',
        '+  return Math.round(sum * 100) / 100;',
        '+}',
        '+export async function loadUsers(prisma: any, ids: string[]) {',
        '+  const users = [];',
        '+  for (const id of ids) {',
        '+    users.push(await prisma.user.findUnique({ where: { id } }));',
        '+  }',
        '+  return users;',
        '+}',
      ].join('\n');
      const { text, isError } = await call('check_change', { diff });
      expect(isError).toBe(false);
      expect(text).toContain('# Check: 2 files, +15 −1');
      expect(text).toContain(
        'Changed the parameters of `TokenService.rotateRefreshToken` (src/auth/token.service.ts:2); 1 call outside this change no longer fits: src/auth/auth.controller.ts:5 passes 1 argument, now takes 2',
      );
      expect(text).toContain(
        'Touches a confirmed decision: "Rotate refresh tokens on every use" (src/auth/token.service.ts L2–4, PR #12)',
      );
      expect(text).toContain('looks identical to existing `sumTotals`');
      expect(text).toContain(
        '`prisma.user.findUnique()` runs once per item inside a loop',
      );
      expect(text).toContain(
        '`loadUsers` (report.ts:8) is new and exported, but nothing uses it yet',
      );
      expect(text).toContain('## Run these tests');
      expect(text).toContain('- src/auth/token.service.spec.ts');

      const bad = await call('check_change', { diff: 'not a diff' });
      expect(bad.isError).toBe(true);
      expect(bad.text).toContain("Couldn't read any files from that diff");
    });

    it('check_change: says so when the diff no longer matches the scan', async () => {
      const { text } = await call('check_change', {
        diff: [
          '--- a/src/auth/token.service.ts',
          '+++ b/src/auth/token.service.ts',
          '@@ -1,2 +1,2 @@',
          ' export class SomethingElse {',
          '-  old() {',
          '+  renamed() {',
        ].join('\n'),
      });
      expect(text).toContain(
        "Couldn't apply the diff to the scanned version of src/auth/token.service.ts",
      );
    });

    it('every answer says which scan it came from and that it is current', async () => {
      const { text } = await call('find_existing', { query: 'hash token' });
      expect(text).toMatch(
        /\n\nSynapse scan ccccccc of main, (just now|\d+ min ago) · up to date with main\.$/,
      );
    });

    it('with `head`: flags files changed since the scan and reads them at HEAD', async () => {
      const outline = await call('read_code', {
        path: 'src/auth/token.service.ts',
        head: HEAD,
      });
      expect(outline.text).toContain('(current version: changed since scan)');
      expect(outline.text).toContain(
        'L6-8  hashToken(value: string, pepper = "")',
      );
      expect(outline.text).not.toContain('legacyRotate');
      expect(outline.text).toContain('⚠ Synapse scan ccccccc of main, ');
      expect(outline.text).toContain(
        'is 2 commits behind your HEAD. Changed since: src/auth/token.service.ts.',
      );

      const fn = await call('read_code', {
        path: 'src/auth/token.service.ts',
        symbol: 'hashToken',
        head: HEAD,
      });
      expect(fn.text).toContain('6  hashToken(value: string, pepper = "") {');

      // plan_change quotes the current lines of a changed file.
      const plan = await call('plan_change', {
        task: 'Add rate limiting to the refresh token endpoint',
        head: HEAD,
        detail: 'full',
      });
      expect(plan.text).toMatch(
        /src\/auth\/token\.service\.ts .*\(changed since scan: lines below are current\)/,
      );
      expect(plan.text).toContain('TokenService.rotateRefreshToken L3–5');
      expect(plan.text).toContain('3  rotateRefreshToken(id: string) {');
      expect(plan.text).toContain(
        'TokenService.legacyRotate (no longer in this file)',
      );
    });

    it('with an unpushed `head`: says local changes are not visible', async () => {
      const { text } = await call('why', {
        path: 'src/billing/invoice.ts',
        head: 'f'.repeat(40),
      });
      expect(text).toContain(
        "Your HEAD isn't on GitHub (unpushed commits or locally applied patches)",
      );
      const bad = await call('why', {
        path: 'src/billing/invoice.ts',
        head: 'main',
      });
      expect(bad.isError).toBe(true);
      expect(bad.text).toContain('"head" should be a commit SHA');
    });

    it('when the default branch moved on: says so and queues a rescan', async () => {
      const github = app.get(GithubApiService);
      // Freshness checks are cached for a minute; start this one fresh.
      app.get(McpToolsService)['freshnessCache'].clear();
      jest.spyOn(github, 'getBranchHeadSha').mockResolvedValueOnce(HEAD);
      const { text } = await call('find_existing', { query: 'hash token' });
      expect(text).toContain('is 2 commits behind main.');
      expect(text).toContain('A rescan is queued.');
      const queued = await prisma.scan.findFirst({
        where: { repositoryId: repository.id, status: 'QUEUED' },
      });
      expect(queued).not.toBeNull();
      if (queued) await prisma.scan.delete({ where: { id: queued.id } });
    });

    it('onboarding: scanned repo and a used agent token count as done', async () => {
      const res = await http()
        .get(`/api/v1/workspaces/${users.owner.ws}/onboarding`)
        .set({ Authorization: `Bearer ${users.owner.jwt}` })
        .expect(200);
      expect(res.body).toEqual({
        repositories: 1,
        scanned: 0, // the mini scan doesn't stamp lastScannedAt
        historySynced: 0,
        latestReview: null,
        aiConnected: true,
      });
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

  describe('plans', () => {
    const ws = () => users.owner.ws;
    const auth = () => ({ Authorization: `Bearer ${users.owner.jwt}` });
    const month = new Date().toISOString().slice(0, 7);
    const expire = () =>
      prisma.workspace.update({
        where: { id: ws() },
        data: { plan: 'FREE', trialEndsAt: new Date(Date.now() - 1000) },
      });
    afterAll(async () => {
      await prisma.workspace.update({
        where: { id: ws() },
        data: { plan: 'FREE', trialEndsAt: new Date(Date.now() + 86_400_000) },
      });
      await prisma.workspaceUsage.deleteMany({ where: { workspaceId: ws() } });
    });

    it('a new workspace is on a Team trial, and briefs are counted', async () => {
      const res = await http()
        .get(`/api/v1/workspaces/${ws()}/plan`)
        .set(auth())
        .expect(200);
      const plan = res.body as {
        plan: string;
        trial: boolean;
        limits: { briefsPerMonth: number; prBot: boolean };
        usage: { briefs: number; repositories: number; developers: number };
      };
      expect(plan.plan).toBe('TEAM');
      expect(plan.trial).toBe(true);
      expect(plan.limits).toMatchObject({ briefsPerMonth: 2000, prBot: true });
      expect(plan.usage.briefs).toBeGreaterThan(0);
      expect(plan.usage.repositories).toBe(1);
      expect(plan.usage.developers).toBe(1);
    });

    it('on Free, a used-up month answers with an upgrade note instead of a brief', async () => {
      await expire();
      await prisma.workspaceUsage.upsert({
        where: { workspaceId_month: { workspaceId: ws(), month } },
        create: { workspaceId: ws(), month, briefs: 50 },
        update: { briefs: 50 },
      });
      const { text, isError } = await call('plan_change', {
        task: 'Add rate limiting to the refresh token endpoint',
      });
      expect(isError).toBe(false);
      expect(text).toContain('used its 50 Synapse briefs for this month');
      expect(text).toContain('asksynapse.in/pricing');
      expect(text).not.toContain('# Edit map');
      // Other tools keep working.
      expect((await call('list_repositories', {})).text).toContain('acme/shop');
    });

    it('on Free, a second repository, an invite and the PR bot are refused politely', async () => {
      await expire();
      const repo = await http()
        .post(`/api/v1/workspaces/${ws()}/repositories`)
        .set(auth())
        .send({
          githubRepoId: '999001',
          owner: 'acme',
          name: 'second',
          defaultBranch: 'main',
          visibility: 'PRIVATE',
        })
        .expect(403);
      expect((repo.body as { message: string }).message).toContain(
        'The Free plan includes 1 private repository',
      );
      const invite = await http()
        .post(`/api/v1/workspaces/${ws()}/invitations`)
        .set(auth())
        .send({ email: `teammate-${run}@synapse.test` })
        .expect(403);
      expect((invite.body as { message: string }).message).toContain(
        'The Free plan includes 1 developer',
      );
      const bot = await http()
        .patch(`/api/v1/workspaces/${ws()}/repositories/${repository.id}`)
        .set(auth())
        .send({ prBotEnabled: true })
        .expect(403);
      expect((bot.body as { message: string }).message).toContain(
        'the PR bot runs on public repositories only',
      );
    });

    it('on Free, 2 public repositories fit on top of the private one, with the PR bot', async () => {
      await expire();
      const add = (id: string) =>
        http()
          .post(`/api/v1/workspaces/${ws()}/repositories`)
          .set(auth())
          .send({
            githubRepoId: id,
            owner: 'acme',
            name: `oss-${id}`,
            defaultBranch: 'main',
            visibility: 'PUBLIC',
          });
      const made: string[] = [];
      try {
        for (const id of ['999101', '999102']) {
          const res = await add(id).expect(201);
          made.push((res.body as { id: string }).id);
        }
        const third = await add('999103').expect(403);
        expect((third.body as { message: string }).message).toContain(
          'The Free plan includes 2 public repositories',
        );
        await http()
          .patch(`/api/v1/workspaces/${ws()}/repositories/${made[0]}`)
          .set(auth())
          .send({ prBotEnabled: true })
          .expect(200);
        const res = await http()
          .get(`/api/v1/workspaces/${ws()}/plan`)
          .set(auth())
          .expect(200);
        const plan = res.body as {
          limits: { repositories: number; publicRepositories: number };
          usage: { repositories: number; publicRepositories: number };
        };
        expect(plan.limits).toMatchObject({
          repositories: 1,
          publicRepositories: 2,
        });
        expect(plan.usage).toMatchObject({
          repositories: 1,
          publicRepositories: 2,
        });
      } finally {
        await prisma.repository.deleteMany({ where: { id: { in: made } } });
      }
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
