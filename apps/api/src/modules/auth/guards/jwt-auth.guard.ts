import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { ACCESS_TOKEN_COOKIE } from '../auth.constants';
import type { AuthenticatedRequest } from '../auth.types';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { TokenService } from '../token.service';

/**
 * Registered globally (APP_GUARD): every route requires a valid access token
 * unless marked @Public(). Secure by default — a new endpoint can't be
 * accidentally left open.
 *
 * Token sources, in order: `Authorization: Bearer <token>` header (API clients,
 * Swagger), then the httpOnly `synapse_at` cookie (the web app).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.extractToken(request);
    if (!token) throw new UnauthorizedException('Authentication required.');

    try {
      const payload = await this.tokens.verifyAccessToken(token);
      request.user = { id: payload.sub, sessionId: payload.sid };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token.');
    }
  }

  private extractToken(request: Request): string | undefined {
    const [scheme, value] = request.headers.authorization?.split(' ') ?? [];
    if (scheme?.toLowerCase() === 'bearer' && value) return value;

    const cookies = request.cookies as Record<string, string> | undefined;
    return cookies?.[ACCESS_TOKEN_COOKIE];
  }
}
