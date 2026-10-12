import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { AuthenticatedRequest } from '../auth.types';
import { TokenService } from '../token.service';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() };
  const tokens = { verifyAccessToken: jest.fn() };
  const guard = new JwtAuthGuard(
    reflector as unknown as Reflector,
    tokens as unknown as TokenService,
  );

  const contextFor = (request: Partial<AuthenticatedRequest>) =>
    ({
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => request }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    jest.clearAllMocks();
    reflector.getAllAndOverride.mockReturnValue(false);
  });

  it('lets @Public() routes through without a token', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);

    await expect(guard.canActivate(contextFor({ headers: {} }))).resolves.toBe(
      true,
    );
    expect(tokens.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('rejects a request with no token', async () => {
    await expect(
      guard.canActivate(contextFor({ headers: {}, cookies: {} })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts a Bearer token and attaches the user', async () => {
    tokens.verifyAccessToken.mockResolvedValue({ sub: 'u-1', sid: 's-1' });
    const request: Partial<AuthenticatedRequest> = {
      headers: { authorization: 'Bearer good-token' },
    };

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(tokens.verifyAccessToken).toHaveBeenCalledWith('good-token');
    expect(request.user).toEqual({ id: 'u-1', sessionId: 's-1' });
  });

  it('falls back to the httpOnly access-token cookie', async () => {
    tokens.verifyAccessToken.mockResolvedValue({ sub: 'u-1', sid: 's-1' });

    await guard.canActivate(
      contextFor({ headers: {}, cookies: { synapse_at: 'cookie-token' } }),
    );

    expect(tokens.verifyAccessToken).toHaveBeenCalledWith('cookie-token');
  });

  it('rejects an invalid or expired token', async () => {
    tokens.verifyAccessToken.mockRejectedValue(new Error('jwt expired'));

    await expect(
      guard.canActivate(
        contextFor({ headers: { authorization: 'Bearer bad' } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
