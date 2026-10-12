import type { CookieOptions, Response } from 'express';

import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_COOKIE_PATH,
  REFRESH_TOKEN_COOKIE,
} from './auth.constants';

interface CookieSettings {
  secure: boolean;
  accessTtlSeconds: number;
}

/**
 * Access cookie: sent to every API route (SameSite=Lax blocks cross-site POSTs → CSRF).
 * Refresh cookie: only sent to /api/v1/auth, SameSite=Strict, never readable by JS.
 */
export function setAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string; refreshExpiresAt: Date },
  settings: CookieSettings,
): void {
  const base: CookieOptions = { httpOnly: true, secure: settings.secure };

  res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, {
    ...base,
    sameSite: 'lax',
    path: '/',
    maxAge: settings.accessTtlSeconds * 1000,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, {
    ...base,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    expires: tokens.refreshExpiresAt,
  });
}

export function clearAuthCookies(res: Response, secure: boolean): void {
  res.clearCookie(ACCESS_TOKEN_COOKIE, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
  });
  res.clearCookie(REFRESH_TOKEN_COOKIE, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  });
}
