import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'node:crypto';

import type { GithubConfig } from '../../config/github.config';
import { GithubApiService, PUBLIC_INSTALLATION_ID } from './github-api.service';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const make = (overrides: Partial<GithubConfig> = {}) => {
  const github: GithubConfig = {
    enabled: true,
    appId: '5287159',
    slug: 'synapsedevapp',
    clientId: 'Iv23test',
    clientSecret: 'secret',
    privateKey,
    webhookSecret: 'whsec-at-least-20-characters',
    apiUrl: 'http://localhost:4000',
    publicToken: '',
    ...overrides,
  };
  return new GithubApiService(new JwtService(), {
    getOrThrow: () => github,
  } as unknown as ConfigService);
};

const jsonResponse = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  }) as Response;

describe('GithubApiService', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('signs a 9-minute RS256 app JWT with the app id as issuer', () => {
    const token = make().createAppJwt();
    const payload = new JwtService().verify<{
      iss: string;
      iat: number;
      exp: number;
    }>(token, { publicKey, algorithms: ['RS256'] });

    expect(payload.iss).toBe('5287159');
    expect(payload.exp - payload.iat).toBe(10 * 60); // iat is back-dated 60 s for clock skew
  });

  it('caches installation tokens until shortly before they expire', async () => {
    const service = make();
    fetchMock.mockResolvedValue(
      jsonResponse({
        token: 'ghs_abc',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      }),
    );

    await expect(service.getInstallationToken('42')).resolves.toBe('ghs_abc');
    await expect(service.getInstallationToken('42')).resolves.toBe('ghs_abc');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses the public-repo token for the public stand-in installation', async () => {
    const off = make();
    expect(off.publicEnabled).toBe(false);
    await expect(
      off.getInstallationToken(PUBLIC_INSTALLATION_ID),
    ).rejects.toMatchObject({ status: 503 });

    const on = make({ publicToken: 'github_pat_public' });
    await expect(on.getInstallationToken(PUBLIC_INSTALLATION_ID)).resolves.toBe(
      'github_pat_public',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads public repositories and hides private or missing ones', async () => {
    const service = make({ publicToken: 'github_pat_public' });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: 1, full_name: 'pallets/flask', private: false }),
    );
    await expect(
      service.getPublicRepo('pallets', 'flask'),
    ).resolves.toMatchObject({ full_name: 'pallets/flask' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 2, private: true }));
    await expect(service.getPublicRepo('acme', 'secret')).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: 'Not Found' }, 404),
    );
    await expect(service.getPublicRepo('acme', 'gone')).resolves.toBeNull();
  });

  it('paginates installation repositories', async () => {
    const service = make();
    const repo = (id: number) => ({ id, name: `r${id}` });
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          token: 't',
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          total_count: 101,
          repositories: Array.from({ length: 100 }, (_, i) => repo(i)),
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ total_count: 101, repositories: [repo(100)] }),
      );

    await expect(service.listInstallationRepos('42')).resolves.toHaveLength(
      101,
    );
  });

  it('builds the authorize URL with our callback and the state', () => {
    const url = new URL(make().authorizeUrl('signed-state'));

    expect(url.origin + url.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:4000/api/v1/auth/github/callback',
    );
    expect(url.searchParams.get('state')).toBe('signed-state');
  });

  it('refuses to work when GitHub is not configured (503)', () => {
    expect(() => make({ enabled: false }).assertEnabled()).toThrow(
      ServiceUnavailableException,
    );
  });

  describe('repository contents', () => {
    const tokenResponse = () =>
      jsonResponse({
        token: 'ghs_abc',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      });

    it('resolves a branch to its head commit SHA', async () => {
      fetchMock
        .mockResolvedValueOnce(tokenResponse())
        .mockResolvedValueOnce(jsonResponse({ commit: { sha: 'abc123' } }));

      await expect(
        make().getBranchHeadSha('42', 'acme', 'app', 'feat/x'),
      ).resolves.toBe('abc123');
      expect((fetchMock.mock.calls as unknown[][])[1][0]).toBe(
        'https://api.github.com/repos/acme/app/branches/feat%2Fx',
      );
    });

    it('streams the tarball and reports GitHub errors', async () => {
      const service = make();
      fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': '3' }),
        body: new Blob(['abc']).stream(),
      });

      const { stream, sizeHint } = await service.downloadTarball(
        '42',
        'acme',
        'app',
        'sha',
      );
      const chunks: Buffer[] = [];
      for await (const chunk of stream)
        chunks.push(Buffer.from(chunk as Uint8Array));
      expect(Buffer.concat(chunks).toString()).toBe('abc');
      expect(sizeHint).toBe(3);

      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 404,
        body: null,
        headers: new Headers(),
      });
      await expect(
        service.downloadTarball('42', 'acme', 'app', 'sha'),
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});
