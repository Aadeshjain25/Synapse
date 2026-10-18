import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';

import { sha256Hex } from '../../common/hash';
import type { AppConfig } from '../../config/app.config';
import { PrismaService } from '../../core/database/prisma.service';
import {
  isAllowedRedirect,
  pkceMatches,
  redirectMatches,
  withParams,
} from './oauth.util';

export const OAUTH_ACCESS_PREFIX = 'syn_oat_';
const REFRESH_PREFIX = 'syn_ort_';
export const OAUTH_SCOPE = 'synapse:read';
const CODE_TTL_MS = 10 * 60_000;
const ACCESS_TTL_S = 60 * 60;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
const TOUCH_INTERVAL_MS = 5 * 60_000;

/** An RFC 6749 error for the token and registration endpoints. */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export interface ConnectedApp {
  id: string;
  client: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

const CIMD_TTL_MS = 60 * 60_000;
const CIMD_MAX_BYTES = 64 * 1024;

/**
 * Fetches and checks a Client ID Metadata Document: HTTPS on a public host
 * with a path, no redirects, small, JSON whose client_id is its own URL,
 * with allowed redirect URIs, for a public client.
 */
export async function fetchClientMetadata(
  url: string,
): Promise<{ name: string; redirectUris: string[] }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BadRequestException('Invalid client_id URL.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== 'https:' ||
    parsed.pathname === '/' ||
    parsed.username ||
    parsed.password ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    /^[\d.]+$/.test(host) ||
    host.includes(':') ||
    host.startsWith('[')
  )
    throw new BadRequestException('This client_id URL is not allowed.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  let text: string;
  try {
    const res = await fetch(url, {
      redirect: 'error',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    text = await res.text();
  } catch {
    throw new BadRequestException(
      "Couldn't read the app's client metadata. Try connecting again.",
    );
  } finally {
    clearTimeout(timer);
  }
  if (text.length > CIMD_MAX_BYTES)
    throw new BadRequestException("The app's client metadata is too large.");
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new BadRequestException(
      "The app's client metadata isn't valid JSON.",
    );
  }
  const redirectUris = Array.isArray(doc.redirect_uris)
    ? doc.redirect_uris.filter((u): u is string => typeof u === 'string')
    : [];
  const method = doc.token_endpoint_auth_method;
  if (
    doc.client_id !== url ||
    !redirectUris.length ||
    redirectUris.some((u) => !isAllowedRedirect(u)) ||
    (method !== undefined && method !== 'none')
  )
    throw new BadRequestException(
      "The app's client metadata doesn't match its client_id or uses unsupported settings.",
    );
  const name =
    typeof doc.client_name === 'string' && doc.client_name.trim()
      ? doc.client_name.trim().slice(0, 100)
      : parsed.hostname;
  return { name, redirectUris: redirectUris.slice(0, 10) };
}

const secret = (prefix: string) =>
  `${prefix}${randomBytes(30).toString('base64url')}`;

/**
 * OAuth 2.1 authorization server for the MCP endpoint, so Claude (claude.ai,
 * Desktop, Cowork, Claude Code) and other MCP clients connect with "Sign in
 * with Synapse" instead of a pasted token.
 *
 * - Clients register themselves (RFC 7591 dynamic client registration).
 * - Authorization code + PKCE S256 only; public clients, no client secret.
 * - One grant per connected app: a 1-hour access token and a 30-day refresh
 *   token that rotates on every use. Only hashes are stored.
 * - Read-only, scoped to the one workspace the user picked on the consent page.
 */
@Injectable()
export class OAuthService {
  private readonly issuer: string;
  private readonly metadataCache = new Map<
    string,
    { at: number; client: { id: string; name: string; redirectUris: string[] } }
  >();

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.issuer = config.getOrThrow<AppConfig>('app').webUrl.replace(/\/$/, '');
  }

  /** The URL MCP clients enter (the web app proxies /api/v1 to the API). */
  get resource(): string {
    return `${this.issuer}/api/v1/mcp`;
  }

  get resourceMetadataUrl(): string {
    return `${this.issuer}/.well-known/oauth-protected-resource`;
  }

  /** RFC 9728 protected resource metadata. */
  protectedResource() {
    return {
      resource: this.resource,
      authorization_servers: [this.issuer],
      scopes_supported: [OAUTH_SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'Synapse',
      resource_documentation: `${this.issuer}/#how`,
    };
  }

  /** RFC 8414 authorization server metadata. */
  authorizationServer() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/oauth/authorize`,
      token_endpoint: `${this.issuer}/api/v1/oauth/token`,
      registration_endpoint: `${this.issuer}/api/v1/oauth/register`,
      scopes_supported: [OAUTH_SCOPE],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      // Clients may identify themselves with a metadata URL (CIMD) instead
      // of registering: Claude's published identity, Claude Code.
      client_id_metadata_document_supported: true,
      service_documentation: `${this.issuer}/#how`,
    };
  }

  /** RFC 7591 dynamic client registration (public clients only). */
  async register(body: Record<string, unknown>) {
    const uris = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.filter((u): u is string => typeof u === 'string')
      : [];
    if (!uris.length || uris.length > 10)
      throw new OAuthError(
        'invalid_redirect_uri',
        'Register between 1 and 10 redirect_uris.',
      );
    const bad = uris.find((u) => !isAllowedRedirect(u));
    if (bad)
      throw new OAuthError(
        'invalid_redirect_uri',
        `Redirect URI not allowed: ${bad.slice(0, 200)} (HTTPS, or HTTP on localhost only).`,
      );
    const method = body.token_endpoint_auth_method;
    if (method !== undefined && method !== 'none')
      throw new OAuthError(
        'invalid_client_metadata',
        'Only public clients are supported (token_endpoint_auth_method "none"); use PKCE.',
      );
    const name =
      typeof body.client_name === 'string' && body.client_name.trim()
        ? body.client_name.trim().slice(0, 100)
        : 'MCP client';
    const client = await this.prisma.oAuthClient.create({
      data: {
        id: `mcp_${randomBytes(16).toString('base64url')}`,
        name,
        redirectUris: uris,
      },
    });
    return {
      client_id: client.id,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    };
  }

  /**
   * The client behind a client_id: a registered one (DCR), or one that
   * identifies itself with an HTTPS metadata document (CIMD), fetched with
   * strict limits and cached, and recorded so codes and grants can refer to it.
   */
  private async client(clientId: string) {
    if (!/^https:\/\//i.test(clientId))
      return this.prisma.oAuthClient.findUnique({ where: { id: clientId } });
    const hit = this.metadataCache.get(clientId);
    if (hit && Date.now() - hit.at < CIMD_TTL_MS) return hit.client;
    const doc = await fetchClientMetadata(clientId);
    const client = await this.prisma.oAuthClient.upsert({
      where: { id: clientId },
      create: { id: clientId, name: doc.name, redirectUris: doc.redirectUris },
      update: { name: doc.name, redirectUris: doc.redirectUris },
    });
    this.metadataCache.set(clientId, { at: Date.now(), client });
    if (this.metadataCache.size > 200) {
      const oldest = this.metadataCache.keys().next().value;
      if (oldest) this.metadataCache.delete(oldest);
    }
    return client;
  }

  /** For the consent page: who is asking, and where the user goes back to. */
  async describe(clientId: string, redirectUri: string) {
    const client = await this.client(clientId);
    if (!client)
      throw new BadRequestException(
        'Unknown app. Remove the connector and add it again.',
      );
    if (!redirectMatches(redirectUri, client.redirectUris))
      throw new BadRequestException(
        "This app's redirect address doesn't match what it registered.",
      );
    return { clientName: client.name, redirectHost: new URL(redirectUri).host };
  }

  /** The user approved on the consent page: issue a one-time code. */
  async approve(
    userId: string,
    input: {
      clientId: string;
      redirectUri: string;
      codeChallenge: string;
      codeChallengeMethod: string;
      workspaceId: string;
      state?: string;
      scope?: string;
    },
  ): Promise<{ redirectTo: string }> {
    await this.describe(input.clientId, input.redirectUri);
    if (input.codeChallengeMethod !== 'S256' || !input.codeChallenge)
      throw new BadRequestException('PKCE with S256 is required.');
    const member = await this.prisma.membership.findUnique({
      where: {
        userId_workspaceId: { userId, workspaceId: input.workspaceId },
      },
      select: { id: true },
    });
    if (!member) throw new ForbiddenException("You're not in that workspace.");
    const code = secret('syn_oac_');
    await this.prisma.oAuthCode.create({
      data: {
        codeHash: sha256Hex(code),
        clientId: input.clientId,
        userId,
        workspaceId: input.workspaceId,
        redirectUri: input.redirectUri,
        codeChallenge: input.codeChallenge,
        scope: OAUTH_SCOPE,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    return {
      redirectTo: withParams(input.redirectUri, {
        code,
        state: input.state,
        iss: this.issuer,
      }),
    };
  }

  /** POST /oauth/token (form-encoded): code exchange or refresh. */
  async token(body: Record<string, unknown>): Promise<TokenResponse> {
    const get = (key: string) =>
      typeof body[key] === 'string' ? body[key] : '';
    switch (get('grant_type')) {
      case 'authorization_code':
        return this.exchange(
          get('code'),
          get('code_verifier'),
          get('redirect_uri'),
          get('client_id'),
        );
      case 'refresh_token':
        return this.refresh(get('refresh_token'), get('client_id'));
      default:
        throw new OAuthError(
          'unsupported_grant_type',
          'Use authorization_code or refresh_token.',
        );
    }
  }

  private async exchange(
    code: string,
    verifier: string,
    redirectUri: string,
    clientId: string,
  ): Promise<TokenResponse> {
    if (!code || !verifier)
      throw new OAuthError(
        'invalid_request',
        'code and code_verifier are required.',
      );
    const row = await this.prisma.oAuthCode.findUnique({
      where: { codeHash: sha256Hex(code) },
    });
    // A code is single-use: claim it atomically before anything else.
    const claimed = row
      ? await this.prisma.oAuthCode.updateMany({
          where: { codeHash: row.codeHash, usedAt: null },
          data: { usedAt: new Date() },
        })
      : { count: 0 };
    if (
      !row ||
      !claimed.count ||
      row.expiresAt.getTime() < Date.now() ||
      (clientId && clientId !== row.clientId) ||
      (redirectUri && redirectUri !== row.redirectUri) ||
      !pkceMatches(verifier, row.codeChallenge)
    )
      throw new OAuthError(
        'invalid_grant',
        'The code is invalid, expired or already used.',
      );
    const access = secret(OAUTH_ACCESS_PREFIX);
    const refresh = secret(REFRESH_PREFIX);
    await this.prisma.oAuthGrant.create({
      data: {
        clientId: row.clientId,
        userId: row.userId,
        workspaceId: row.workspaceId,
        scope: row.scope,
        accessHash: sha256Hex(access),
        accessExpiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000),
        refreshHash: sha256Hex(refresh),
        refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      },
    });
    return this.response(access, refresh);
  }

  private async refresh(
    token: string,
    clientId: string,
  ): Promise<TokenResponse> {
    if (!token.startsWith(REFRESH_PREFIX))
      throw new OAuthError('invalid_grant', 'Unknown refresh token.');
    const grant = await this.prisma.oAuthGrant.findUnique({
      where: { refreshHash: sha256Hex(token) },
    });
    if (
      !grant ||
      grant.revokedAt ||
      grant.refreshExpiresAt.getTime() < Date.now() ||
      (clientId && clientId !== grant.clientId)
    )
      throw new OAuthError(
        'invalid_grant',
        'The refresh token is invalid, expired or revoked.',
      );
    const access = secret(OAUTH_ACCESS_PREFIX);
    const refresh = secret(REFRESH_PREFIX);
    // Rotate both; the old refresh token stops working in the same write.
    const { count } = await this.prisma.oAuthGrant.updateMany({
      where: { id: grant.id, refreshHash: grant.refreshHash },
      data: {
        accessHash: sha256Hex(access),
        accessExpiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000),
        refreshHash: sha256Hex(refresh),
        refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      },
    });
    if (!count)
      throw new OAuthError(
        'invalid_grant',
        'The refresh token was already used.',
      );
    return this.response(access, refresh);
  }

  private response(access: string, refresh: string): TokenResponse {
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_S,
      refresh_token: refresh,
      scope: OAUTH_SCOPE,
    };
  }

  /** The owner of an OAuth access token, if valid and still a member. */
  async resolveAccess(
    token: string,
  ): Promise<{ userId: string; workspaceId: string } | null> {
    if (!token.startsWith(OAUTH_ACCESS_PREFIX) || token.length > 200)
      return null;
    const grant = await this.prisma.oAuthGrant.findUnique({
      where: { accessHash: sha256Hex(token) },
    });
    if (
      !grant ||
      grant.revokedAt ||
      grant.accessExpiresAt.getTime() < Date.now()
    )
      return null;
    const member = await this.prisma.membership.findUnique({
      where: {
        userId_workspaceId: {
          userId: grant.userId,
          workspaceId: grant.workspaceId,
        },
      },
      select: { id: true },
    });
    if (!member) return null;
    if (
      !grant.lastUsedAt ||
      Date.now() - grant.lastUsedAt.getTime() > TOUCH_INTERVAL_MS
    ) {
      await this.prisma.oAuthGrant.update({
        where: { id: grant.id },
        data: { lastUsedAt: new Date() },
      });
    }
    return { userId: grant.userId, workspaceId: grant.workspaceId };
  }

  /** Apps the user connected to this workspace (Settings → AI agents). */
  async list(workspaceId: string, userId: string): Promise<ConnectedApp[]> {
    const grants = await this.prisma.oAuthGrant.findMany({
      where: {
        workspaceId,
        userId,
        revokedAt: null,
        refreshExpiresAt: { gt: new Date() },
      },
      include: { client: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return grants.map((g) => ({
      id: g.id,
      client: g.client.name,
      createdAt: g.createdAt,
      lastUsedAt: g.lastUsedAt,
    }));
  }

  async revoke(workspaceId: string, userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.oAuthGrant.updateMany({
      where: { id, workspaceId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!count) throw new NotFoundException('Connection not found.');
  }
}
