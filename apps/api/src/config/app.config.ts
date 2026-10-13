export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  webUrl: string;
  /** Number of proxy hops to trust for X-Forwarded-For (0 = none). */
  trustProxy: number;
}

export default (): { app: AppConfig } => ({
  app: {
    nodeEnv: (process.env.NODE_ENV as AppConfig['nodeEnv']) ?? 'development',
    port: parseInt(process.env.PORT ?? '4000', 10),
    webUrl: process.env.WEB_URL ?? 'http://localhost:3000',
    trustProxy: parseInt(process.env.TRUST_PROXY ?? '0', 10),
  },
});
