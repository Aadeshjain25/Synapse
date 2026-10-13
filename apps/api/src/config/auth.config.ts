export interface AuthConfig {
  accessSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  /** Send cookies only over HTTPS. On in production, off on http://localhost. */
  cookieSecure: boolean;
  /** false = invite-only: only allow-listed emails or people with a pending invitation can sign up. */
  signupsOpen: boolean;
  /** Lower-cased emails ("a@b.com") and domains ("@acme.com") that may always sign up. */
  signupAllowlist: string[];
}

export default (): { auth: AuthConfig } => ({
  auth: {
    accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    accessTtlSeconds: parseInt(
      process.env.ACCESS_TOKEN_TTL_SECONDS ?? '900',
      10,
    ),
    refreshTtlDays: parseInt(process.env.REFRESH_TOKEN_TTL_DAYS ?? '30', 10),
    cookieSecure: process.env.NODE_ENV === 'production',
    signupsOpen: process.env.SIGNUPS_OPEN !== 'false',
    signupAllowlist: (process.env.SIGNUP_ALLOWLIST ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  },
});
