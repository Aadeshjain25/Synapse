import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';

import { sha256Hex } from '../../common/hash';
import type { AuthConfig } from '../../config/auth.config';
import { JWT_AUDIENCE, JWT_ISSUER } from './auth.constants';
import type { AccessTokenPayload } from './auth.types';

@Injectable()
export class TokenService {
  private readonly config: AuthConfig;

  constructor(
    private readonly jwt: JwtService,
    configService: ConfigService,
  ) {
    this.config = configService.getOrThrow<AuthConfig>('auth');
  }

  get accessTtlSeconds(): number {
    return this.config.accessTtlSeconds;
  }

  get refreshTtlMs(): number {
    return this.config.refreshTtlDays * 24 * 60 * 60 * 1000;
  }

  signAccessToken(userId: string, sessionId: string): Promise<string> {
    const payload: AccessTokenPayload = { sub: userId, sid: sessionId };
    return this.jwt.signAsync(payload, {
      secret: this.config.accessSecret,
      expiresIn: this.config.accessTtlSeconds,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithm: 'HS256',
    });
  }

  /** Throws if the token is invalid, expired, or signed for another issuer/audience. */
  verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    return this.jwt.verifyAsync<AccessTokenPayload>(token, {
      secret: this.config.accessSecret,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['HS256'],
    });
  }

  /** 256 bits of randomness, URL-safe. Opaque — not a JWT. */
  generateRefreshToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /** Only the SHA-256 of a refresh token is stored in the database. */
  hashToken(token: string): string {
    return sha256Hex(token);
  }
}
