import { createHash } from 'node:crypto';

import {
  isAllowedRedirect,
  pkceMatches,
  redirectMatches,
  withParams,
} from './oauth.util';

describe('pkceMatches (S256)', () => {
  const verifier = 'dBjftJeZ4CVP-mJ92K9DZ0ZbA9_bCmvQkJ-rKM2p6W8xyz';
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  it('accepts the right verifier, rejects others and malformed ones', () => {
    expect(pkceMatches(verifier, challenge)).toBe(true);
    expect(pkceMatches(`${verifier}x`, challenge)).toBe(false);
    expect(pkceMatches('short', challenge)).toBe(false);
  });
});

describe('redirect URIs', () => {
  it('allows HTTPS anywhere, HTTP only on loopback, no fragments', () => {
    expect(isAllowedRedirect('https://claude.ai/api/mcp/auth_callback')).toBe(
      true,
    );
    expect(isAllowedRedirect('http://localhost/callback')).toBe(true);
    expect(isAllowedRedirect('http://127.0.0.1:3118/callback')).toBe(true);
    expect(isAllowedRedirect('http://evil.com/callback')).toBe(false);
    expect(isAllowedRedirect('https://claude.ai/cb#x')).toBe(false);
    expect(isAllowedRedirect('javascript:alert(1)')).toBe(false);
  });

  it('matches exactly, ignoring only the port on loopback (RFC 8252)', () => {
    const registered = [
      'https://claude.ai/api/mcp/auth_callback',
      'http://localhost/callback',
    ];
    expect(
      redirectMatches('https://claude.ai/api/mcp/auth_callback', registered),
    ).toBe(true);
    expect(redirectMatches('http://localhost:51234/callback', registered)).toBe(
      true,
    );
    expect(redirectMatches('http://localhost:51234/other', registered)).toBe(
      false,
    );
    expect(redirectMatches('http://127.0.0.1:51234/callback', registered)).toBe(
      false,
    );
    expect(
      redirectMatches('https://claude.ai/api/mcp/auth_callback2', registered),
    ).toBe(false);
  });

  it('appends response parameters', () => {
    expect(
      withParams('https://claude.ai/cb?x=1', {
        code: 'c',
        state: 's',
        empty: '',
      }),
    ).toBe('https://claude.ai/cb?x=1&code=c&state=s');
  });
});
