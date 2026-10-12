import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { CookieOptions } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';

import type { AppConfig } from '../../config/app.config';
import type { AuthConfig } from '../../config/auth.config';
import type { GithubStatePayload } from './github.types';

export const GITHUB_NONCE_COOKIE = 'synapse_gh_nonce';
const STATE_AUDIENCE = 'synapse-github-state';
const STATE_TTL_SECONDS = 10 * 60;

/**
 * The OAuth `state` parameter, done properly:
 *  • signed (HS256) and short-lived (10 min), so it can't be forged or replayed later
 *  • bound to this browser through a random nonce in an httpOnly cookie — a
 *    state value stolen from someone else's browser fails the nonce check
 *    (protects against login CSRF and installation hijacking)
 */
@Injectable()
export class GithubStateService {
  private readonly secret: string;
  private readonly secure: boolean;

  constructor(
    private readonly jwt: JwtService,
    configService: ConfigService,
  ) {
    this.secret = configService.getOrThrow<AuthConfig>('auth').accessSecret;
    this.secure =
      configService.getOrThrow<AppConfig>('app').nodeEnv === 'production';
  }

  newNonce(): string {
    return randomBytes(16).toString('base64url');
  }

  sign(payload: GithubStatePayload): string {
    return this.jwt.sign(payload, {
      secret: this.secret,
      audience: STATE_AUDIENCE,
      expiresIn: STATE_TTL_SECONDS,
      algorithm: 'HS256',
    });
  }

  verify(
    state: string | undefined,
    cookieNonce: string | undefined,
    expected: GithubStatePayload['purpose'],
  ): GithubStatePayload {
    if (!state || !cookieNonce) throw this.invalid();

    let payload: GithubStatePayload;
    try {
      payload = this.jwt.verify<GithubStatePayload>(state, {
        secret: this.secret,
        audience: STATE_AUDIENCE,
        algorithms: ['HS256'],
      });
    } catch {
      throw this.invalid();
    }

    const a = Buffer.from(payload.nonce);
    const b = Buffer.from(cookieNonce);
    if (
      payload.purpose !== expected ||
      a.length !== b.length ||
      !timingSafeEqual(a, b)
    ) {
      throw this.invalid();
    }
    return payload;
  }

  cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'lax', // must survive the top-level redirect back from github.com
      path: '/api/v1',
      maxAge: STATE_TTL_SECONDS * 1000,
    };
  }

  private invalid() {
    return new UnauthorizedException('Invalid or expired GitHub state.');
  }
}
