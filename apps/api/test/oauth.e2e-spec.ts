import { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';

interface TokenBody {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  error?: string;
}

/** "Sign in with Synapse" for MCP clients: discovery, DCR, consent, PKCE, refresh, revoke. */
describe('OAuth for MCP clients (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const email = `oauth-${run}@synapse.test`;
  let jwt: string;
  let workspaceId: string;
  let clientId: string;
  const callback = 'https://claude.ai/api/mcp/auth_callback';
  const verifier = `v-${randomUUID()}-${randomUUID()}`;
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  const http = () => request(app.getHttpServer());
  const mcp = (bearer?: string) => {
    const req = http().post('/api/v1/mcp');
    if (bearer) req.set({ Authorization: `Bearer ${bearer}` });
    return req.send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  };
  const approve = (overrides: Record<string, string> = {}) =>
    http()
      .post('/api/v1/oauth/authorize')
      .set({ Authorization: `Bearer ${jwt}` })
      .send({
        clientId,
        redirectUri: callback,
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        workspaceId,
        state: 'xyz',
        ...overrides,
      });
  const codeFrom = (redirectTo: string) =>
    new URL(redirectTo).searchParams.get('code') as string;
  const token = (form: Record<string, string>) =>
    http().post('/api/v1/oauth/token').type('form').send(form);

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({ email, password: 'e2e-password-123', name: 'OAuth' })
      .expect(201);
    jwt = (res.body as AuthResponseDto).accessToken;
    const list = await http()
      .get('/api/v1/workspaces')
      .set({ Authorization: `Bearer ${jwt}` });
    workspaceId = (list.body as WorkspaceDto[])[0].id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { email } });
    if (clientId)
      await prisma.oAuthClient.deleteMany({ where: { id: clientId } });
    await app.close();
  });

  it('serves discovery metadata and points 401s at it', async () => {
    const resource = await http()
      .get('/api/v1/oauth/protected-resource')
      .expect(200);
    expect(resource.body).toMatchObject({
      resource: 'http://localhost:3000/api/v1/mcp',
      authorization_servers: ['http://localhost:3000'],
    });
    const server = await http().get('/api/v1/oauth/metadata').expect(200);
    expect(server.body).toMatchObject({
      issuer: 'http://localhost:3000',
      authorization_endpoint: 'http://localhost:3000/oauth/authorize',
      token_endpoint: 'http://localhost:3000/api/v1/oauth/token',
      registration_endpoint: 'http://localhost:3000/api/v1/oauth/register',
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
    const denied = await mcp().expect(401);
    expect(denied.headers['www-authenticate']).toContain(
      'resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource"',
    );
  });

  it('registers clients dynamically (HTTPS or loopback redirects only)', async () => {
    const bad = await http()
      .post('/api/v1/oauth/register')
      .send({ client_name: 'Evil', redirect_uris: ['http://evil.com/cb'] })
      .expect(400);
    expect(bad.body).toMatchObject({ error: 'invalid_redirect_uri' });
    const res = await http()
      .post('/api/v1/oauth/register')
      .send({
        client_name: 'Claude',
        redirect_uris: [callback, 'http://localhost/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
      })
      .expect(201);
    clientId = (res.body as { client_id: string }).client_id;
    expect(res.body).toMatchObject({
      client_name: 'Claude',
      token_endpoint_auth_method: 'none',
    });
  });

  it('shows the consent page who is asking; loopback redirects may change port', async () => {
    const ok = await http()
      .get('/api/v1/oauth/authorize/check')
      .query({ client_id: clientId, redirect_uri: callback })
      .expect(200);
    expect(ok.body).toEqual({
      clientName: 'Claude',
      redirectHost: 'claude.ai',
    });
    await http()
      .get('/api/v1/oauth/authorize/check')
      .query({
        client_id: clientId,
        redirect_uri: 'http://localhost:51234/callback',
      })
      .expect(200);
    await http()
      .get('/api/v1/oauth/authorize/check')
      .query({ client_id: clientId, redirect_uri: 'https://evil.com/cb' })
      .expect(400);
  });

  it('code + PKCE → tokens that work on /mcp; codes are single-use', async () => {
    // Wrong verifier: rejected (and the code is burned).
    const first = await approve().expect(200);
    const redirectTo = (first.body as { redirectTo: string }).redirectTo;
    expect(redirectTo).toMatch(
      /^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?code=syn_oac_/,
    );
    expect(new URL(redirectTo).searchParams.get('state')).toBe('xyz');
    const wrong = await token({
      grant_type: 'authorization_code',
      code: codeFrom(redirectTo),
      code_verifier: `${verifier}-nope`,
      client_id: clientId,
      redirect_uri: callback,
    }).expect(400);
    expect(wrong.body).toMatchObject({ error: 'invalid_grant' });

    const second = await approve().expect(200);
    const code = codeFrom((second.body as { redirectTo: string }).redirectTo);
    const exchange = {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: callback,
    };
    const ok = await token(exchange).expect(200);
    const tokens = ok.body as TokenBody;
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
    expect(tokens.access_token).toMatch(/^syn_oat_/);
    expect(ok.headers['cache-control']).toBe('no-store');
    await token(exchange).expect(400);

    const listed = await mcp(tokens.access_token).expect(200);
    expect(
      (listed.body as { result: { tools: { annotations: unknown }[] } }).result
        .tools[0].annotations,
    ).toMatchObject({ readOnlyHint: true, destructiveHint: false });

    // Refresh rotates both tokens; the old ones stop working.
    const refreshed = await token({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: clientId,
    }).expect(200);
    const next = refreshed.body as TokenBody;
    await mcp(next.access_token).expect(200);
    await mcp(tokens.access_token).expect(401);
    await token({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
    }).expect(400);

    // Settings → AI agents lists the connection; disconnecting cuts it off.
    const apps = await http()
      .get(`/api/v1/workspaces/${workspaceId}/connected-apps`)
      .set({ Authorization: `Bearer ${jwt}` })
      .expect(200);
    const connected = apps.body as { id: string; client: string }[];
    expect(connected.map((a) => a.client)).toEqual(['Claude']);
    await http()
      .delete(
        `/api/v1/workspaces/${workspaceId}/connected-apps/${connected[0].id}`,
      )
      .set({ Authorization: `Bearer ${jwt}` })
      .expect(204);
    await mcp(next.access_token).expect(401);
    await token({
      grant_type: 'refresh_token',
      refresh_token: next.refresh_token,
    }).expect(400);
  });

  it('accepts clients that identify with a metadata URL (CIMD), like Claude', async () => {
    const cimd = 'https://claude.ai/oauth/test-client-metadata';
    const metadata = await http().get('/api/v1/oauth/metadata').expect(200);
    expect(metadata.body).toMatchObject({
      client_id_metadata_document_supported: true,
    });
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            client_id: cimd,
            client_name: 'Claude',
            redirect_uris: [callback],
            token_endpoint_auth_method: 'none',
          }),
        ),
    } as Response);
    const info = await http()
      .get('/api/v1/oauth/authorize/check')
      .query({ client_id: cimd, redirect_uri: callback })
      .expect(200);
    expect(info.body).toEqual({
      clientName: 'Claude',
      redirectHost: 'claude.ai',
    });
    const approved = await approve({ clientId: cimd }).expect(200);
    const code = codeFrom((approved.body as { redirectTo: string }).redirectTo);
    const tokens = await token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: cimd,
      redirect_uri: callback,
    }).expect(200);
    await mcp((tokens.body as TokenBody).access_token).expect(200);
    fetchSpy.mockRestore();
    await prisma.oAuthClient.deleteMany({ where: { id: cimd } });
  });

  it("can't authorize a workspace you're not in, or without PKCE", async () => {
    await approve({ workspaceId: randomUUID() }).expect(403);
    await approve({ codeChallengeMethod: 'plain' }).expect(400);
  });
});
