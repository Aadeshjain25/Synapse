import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import type { AuthConfig } from '../../config/auth.config';
import { TokenService } from './token.service';

const makeService = (overrides: Partial<AuthConfig> = {}) => {
  const auth: AuthConfig = {
    accessSecret: 'test-secret-that-is-at-least-32-characters-long',
    accessTtlSeconds: 900,
    refreshTtlDays: 30,
    cookieSecure: false,
    signupsOpen: true,
    signupAllowlist: [],
    ...overrides,
  };
  const config = { getOrThrow: () => auth } as unknown as ConfigService;
  return new TokenService(new JwtService(), config);
};

describe('TokenService', () => {
  const service = makeService();

  it('signs an access token that verifies back to the same user and session', async () => {
    const token = await service.signAccessToken('user-1', 'session-1');

    await expect(service.verifyAccessToken(token)).resolves.toMatchObject({
      sub: 'user-1',
      sid: 'session-1',
    });
  });

  it('rejects a token signed with a different secret', async () => {
    const forged = await makeService({
      accessSecret: 'another-secret-that-is-at-least-32-characters',
    }).signAccessToken('user-1', 'session-1');

    await expect(service.verifyAccessToken(forged)).rejects.toThrow();
  });

  it('generates unique, URL-safe 256-bit refresh tokens', () => {
    const a = service.generateRefreshToken();
    const b = service.generateRefreshToken();

    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hashes tokens deterministically with SHA-256 (64 hex chars)', () => {
    const hash = service.hashToken('abc');

    expect(hash).toBe(service.hashToken('abc'));
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain('abc');
  });

  it('exposes TTLs from config', () => {
    expect(service.accessTtlSeconds).toBe(900);
    expect(service.refreshTtlMs).toBe(30 * 24 * 60 * 60 * 1000);
  });
});
