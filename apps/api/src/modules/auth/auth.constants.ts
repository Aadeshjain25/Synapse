export const ACCESS_TOKEN_COOKIE = 'synapse_at';
export const REFRESH_TOKEN_COOKIE = 'synapse_rt';
/** The refresh cookie is only sent to auth endpoints, never to the rest of the API. */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
/**
 * Two tabs refreshing at the same moment both present the same token; the
 * loser of that race should simply get 401, not trigger theft detection.
 */
export const REFRESH_REUSE_GRACE_MS = 10_000;
export const JWT_ISSUER = 'synapse-api';
export const JWT_AUDIENCE = 'synapse';
