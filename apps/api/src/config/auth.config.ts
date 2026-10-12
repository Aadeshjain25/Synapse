export interface AuthConfig {
  accessSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  /** Send cookies only over HTTPS. On in production, off on http://localhost. */
  cookieSecure: boolean;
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
  },
});
