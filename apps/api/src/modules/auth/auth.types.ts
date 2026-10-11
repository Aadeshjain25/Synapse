import type { Request } from 'express';

/** What the JWT guard attaches to every authenticated request. */
export interface AuthenticatedUser {
  id: string;
  sessionId: string;
}

export interface AccessTokenPayload {
  sub: string;
  sid: string;
}

export type AuthenticatedRequest = Request & { user: AuthenticatedUser };

/** Client details stored on the session for the "active sessions" view later. */
export interface ClientInfo {
  userAgent?: string;
  ipAddress?: string;
}
