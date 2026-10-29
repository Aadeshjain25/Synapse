import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { Readable } from 'node:stream';

import type { GithubConfig } from '../../config/github.config';
import type {
  GithubEmail,
  GithubInstallationResponse,
  GithubRepo,
  GithubUser,
} from './github.types';

const API = 'https://api.github.com';

/**
 * Stand-in installation for public repositories scanned without the GitHub
 * App (public repo pages): its "installation token" is GITHUB_PUBLIC_TOKEN,
 * so the scan, history and code readers work unchanged.
 */
export const PUBLIC_INSTALLATION_ID = 'public';
const MAX_PAGES = 10; // 1 000 items — plenty for Phase 1

export class GithubApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Thin GitHub REST client built on `fetch` (no SDK — fewer dependencies, and
 * every call is explicit and easy to mock).
 *
 * Three kinds of credentials:
 *  • App JWT (RS256, 9 min)      — "I am the Synapse app": read installation details
 *  • Installation token (1 h)    — "act inside this installation": list its repos
 *  • User token (OAuth, per call) — "act as this GitHub user": identity, emails,
 *                                   which installations they can access
 * Installation tokens are cached in memory only; nothing is ever written to the DB.
 */
@Injectable()
export class GithubApiService {
  private readonly logger = new Logger(GithubApiService.name);
  private readonly config: GithubConfig;
  private readonly installationTokens = new Map<
    string,
    { token: string; expiresAt: number }
  >();

  constructor(
    private readonly jwt: JwtService,
    configService: ConfigService,
  ) {
    this.config = configService.getOrThrow<GithubConfig>('github');
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  assertEnabled(): void {
    if (!this.config.enabled) {
      throw new ServiceUnavailableException(
        'GitHub integration is not configured on this server.',
      );
    }
  }

  // ─── App-level ──────────────────────────────────────────────────────────

  /** Short-lived JWT proving we are the GitHub App (signed with the app's private key). */
  createAppJwt(): string {
    const now = Math.floor(Date.now() / 1000);
    return this.jwt.sign(
      { iat: now - 60, exp: now + 9 * 60, iss: this.config.appId },
      { privateKey: this.config.privateKey, algorithm: 'RS256' },
    );
  }

  getInstallation(installationId: string): Promise<GithubInstallationResponse> {
    return this.request(
      `/app/installations/${installationId}`,
      this.createAppJwt(),
    );
  }

  /** Whether public repo pages can scan (a public-repo token is set). */
  get publicEnabled(): boolean {
    return !!this.config.publicToken;
  }

  /** Installation access token, cached until 5 minutes before it expires. */
  async getInstallationToken(installationId: string): Promise<string> {
    if (installationId === PUBLIC_INSTALLATION_ID) {
      if (!this.config.publicToken)
        throw new GithubApiError(503, 'Public repository scanning is off.');
      return this.config.publicToken;
    }
    const cached = this.installationTokens.get(installationId);
    if (cached && cached.expiresAt - Date.now() > 5 * 60_000)
      return cached.token;

    const result = await this.request<{ token: string; expires_at: string }>(
      `/app/installations/${installationId}/access_tokens`,
      this.createAppJwt(),
      'POST',
    );
    this.installationTokens.set(installationId, {
      token: result.token,
      expiresAt: new Date(result.expires_at).getTime(),
    });
    return result.token;
  }

  /** A public repository's details, or null if it's missing or private. */
  async getPublicRepo(owner: string, repo: string): Promise<GithubRepo | null> {
    const token = await this.getInstallationToken(PUBLIC_INSTALLATION_ID);
    try {
      const result = await this.request<GithubRepo>(
        `/repos/${enc(owner)}/${enc(repo)}`,
        token,
      );
      return result.private ? null : result;
    } catch (error) {
      if (error instanceof GithubApiError && error.status === 404) return null;
      throw error;
    }
  }

  async listInstallationRepos(installationId: string): Promise<GithubRepo[]> {
    const token = await this.getInstallationToken(installationId);
    const repos: GithubRepo[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const result = await this.request<{
        total_count: number;
        repositories: GithubRepo[];
      }>(`/installation/repositories?per_page=100&page=${page}`, token);
      repos.push(...result.repositories);
      if (
        repos.length >= result.total_count ||
        result.repositories.length === 0
      )
        break;
    }
    return repos;
  }

  // ─── Repository contents (installation token) ───────────────────────────

  /** Current commit SHA of a branch. */
  async getBranchHeadSha(
    installationId: string,
    owner: string,
    repo: string,
    branch: string,
  ): Promise<string> {
    const token = await this.getInstallationToken(installationId);
    const result = await this.request<{ commit: { sha: string } }>(
      `/repos/${enc(owner)}/${enc(repo)}/branches/${enc(branch)}`,
      token,
    );
    return result.commit.sha;
  }

  /**
   * What changed between two commits: how far apart they are and which files
   * differ (GitHub caps the list at 300). 404 when `head` isn't on GitHub,
   * e.g. a local commit that hasn't been pushed.
   */
  async compareCommits(
    installationId: string,
    owner: string,
    repo: string,
    base: string,
    head: string,
  ): Promise<{
    status: string;
    aheadBy: number;
    behindBy: number;
    files: string[];
  }> {
    const token = await this.getInstallationToken(installationId);
    const result = await this.request<{
      status: string;
      ahead_by: number;
      behind_by: number;
      files?: { filename: string; previous_filename?: string }[];
    }>(
      `/repos/${enc(owner)}/${enc(repo)}/compare/${enc(base)}...${enc(head)}?per_page=300`,
      token,
    );
    return {
      status: result.status,
      aheadBy: result.ahead_by,
      behindBy: result.behind_by,
      files: (result.files ?? []).flatMap((f) =>
        f.previous_filename ? [f.filename, f.previous_filename] : [f.filename],
      ),
    };
  }

  /**
   * The repository at `ref` as a gzipped tarball stream. GitHub redirects to
   * codeload.github.com with a short-lived signed URL; fetch follows it and
   * drops our Authorization header on the way (it isn't needed there).
   */
  async downloadTarball(
    installationId: string,
    owner: string,
    repo: string,
    ref: string,
  ): Promise<{ stream: Readable; sizeHint: number | null }> {
    const token = await this.getInstallationToken(installationId);
    const path = `/repos/${enc(owner)}/${enc(repo)}/tarball/${enc(ref)}`;
    const response = await fetch(`${API}${path}`, {
      headers: this.headers(token),
      redirect: 'follow',
    });
    if (!response.ok || !response.body) {
      this.logger.warn(`GitHub GET ${path} → ${response.status}`);
      throw new GithubApiError(
        response.status,
        `GitHub API ${response.status} on ${path}`,
      );
    }
    const length = response.headers.get('content-length');
    return {
      stream: Readable.fromWeb(
        response.body as import('node:stream/web').ReadableStream,
      ),
      sizeHint: length ? Number(length) : null,
    };
  }

  /**
   * GET any repository-scoped REST path with the installation token, e.g.
   * `/repos/acme/app/pulls?state=all`. Used by the history miner.
   */
  async getForInstallation<T>(
    installationId: string,
    path: string,
  ): Promise<T> {
    const token = await this.getInstallationToken(installationId);
    return this.request<T>(path, token);
  }

  /**
   * Write to a repository-scoped REST path with the installation token. Only
   * used by the PR bot to create or edit its own comment (needs the app's
   * "Pull requests: write" or "Issues: write" permission).
   */
  async writeForInstallation<T>(
    installationId: string,
    path: string,
    method: 'POST' | 'PATCH',
    body: unknown,
  ): Promise<T> {
    const token = await this.getInstallationToken(installationId);
    return this.request<T>(path, token, method, body);
  }

  /**
   * Run a GraphQL query with the installation token. Used for line-level
   * blame (which commit last changed a line), which REST doesn't offer.
   */
  async graphqlForInstallation<T>(
    installationId: string,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    const token = await this.getInstallationToken(installationId);
    const result = await this.request<{
      data?: T;
      errors?: { message: string }[];
    }>('/graphql', token, 'POST', { query, variables });
    if (result.errors?.length || !result.data) {
      throw new GithubApiError(
        502,
        `GitHub GraphQL: ${result.errors?.[0]?.message ?? 'no data'}`,
      );
    }
    return result.data;
  }

  // ─── User (OAuth) ───────────────────────────────────────────────────────

  authorizeUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.oauthRedirectUri(),
      state,
    });
    return `https://github.com/login/oauth/authorize?${params.toString()}`;
  }

  installUrl(state: string): string {
    return `https://github.com/apps/${this.config.slug}/installations/new?state=${encodeURIComponent(state)}`;
  }

  oauthRedirectUri(): string {
    return `${this.config.apiUrl}/api/v1/auth/github/callback`;
  }

  /** Exchange the OAuth `code` for a user access token (used once, never stored). */
  async exchangeCode(code: string): Promise<string> {
    const response = await fetch(
      'https://github.com/login/oauth/access_token',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          code,
          redirect_uri: this.oauthRedirectUri(),
        }),
      },
    );
    const body = (await response.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!response.ok || !body.access_token) {
      throw new GithubApiError(
        response.status,
        body.error_description ?? body.error ?? 'OAuth code exchange failed',
      );
    }
    return body.access_token;
  }

  getUser(userToken: string): Promise<GithubUser> {
    return this.request('/user', userToken);
  }

  getUserEmails(userToken: string): Promise<GithubEmail[]> {
    return this.request('/user/emails', userToken);
  }

  /** Ids of the app installations this GitHub user can access. */
  async getUserInstallationIds(userToken: string): Promise<string[]> {
    const ids: string[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const result = await this.request<{
        total_count: number;
        installations: { id: number }[];
      }>(`/user/installations?per_page=100&page=${page}`, userToken);
      ids.push(...result.installations.map((i) => String(i.id)));
      if (ids.length >= result.total_count || result.installations.length === 0)
        break;
    }
    return ids;
  }

  // ─── HTTP ───────────────────────────────────────────────────────────────

  private async request<T>(
    path: string,
    token: string,
    method: 'GET' | 'POST' | 'PATCH' = 'GET',
    body?: unknown,
  ): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      method,
      headers:
        body === undefined
          ? this.headers(token)
          : { ...this.headers(token), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      // Primary/secondary rate limits come back as 403 or 429; normalise to 429.
      const limited =
        response.status === 429 ||
        (response.status === 403 &&
          response.headers?.get('x-ratelimit-remaining') === '0');
      if (limited) {
        this.logger.warn(`GitHub rate limit on ${method} ${path}`);
        throw new GithubApiError(429, `GitHub rate limit on ${path}`);
      }
      const text = await response.text();
      // A file that isn't there (404 on /contents/…) is a normal answer for
      // callers that probe for optional files (package.json per folder).
      const missingFile =
        response.status === 404 && path.includes('/contents/');
      const line = `GitHub ${method} ${path} → ${response.status}: ${text.slice(0, 200)}`;
      if (missingFile) this.logger.debug(line);
      else this.logger.warn(line);
      throw new GithubApiError(
        response.status,
        `GitHub API ${response.status} on ${path}`,
      );
    }
    return (await response.json()) as T;
  }

  private headers(token: string): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'synapse-api',
    };
  }
}

const enc = encodeURIComponent;
