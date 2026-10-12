import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { GithubStateService } from './github-state.service';

describe('GithubStateService', () => {
  const config = {
    getOrThrow: (key: string) =>
      key === 'auth'
        ? { accessSecret: 'test-secret-that-is-at-least-32-characters-long' }
        : { nodeEnv: 'test' },
  } as unknown as ConfigService;
  const service = new GithubStateService(new JwtService(), config);

  it('round-trips a signed state when the browser nonce matches', () => {
    const nonce = service.newNonce();
    const state = service.sign({
      purpose: 'install',
      nonce,
      workspaceId: 'w-1',
      userId: 'u-1',
    });

    expect(service.verify(state, nonce, 'install')).toMatchObject({
      purpose: 'install',
      workspaceId: 'w-1',
      userId: 'u-1',
    });
  });

  it('rejects a state replayed in another browser (nonce cookie mismatch)', () => {
    const state = service.sign({ purpose: 'login', nonce: service.newNonce() });

    expect(() => service.verify(state, service.newNonce(), 'login')).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a state issued for a different purpose', () => {
    const nonce = service.newNonce();
    const state = service.sign({ purpose: 'login', nonce });

    expect(() => service.verify(state, nonce, 'link')).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a tampered or missing state', () => {
    const nonce = service.newNonce();
    const state = service.sign({ purpose: 'login', nonce });

    expect(() => service.verify(`${state}x`, nonce, 'login')).toThrow(
      UnauthorizedException,
    );
    expect(() => service.verify(undefined, nonce, 'login')).toThrow(
      UnauthorizedException,
    );
    expect(() => service.verify(state, undefined, 'login')).toThrow(
      UnauthorizedException,
    );
  });
});
