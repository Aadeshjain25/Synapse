export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  webUrl: string;
}

export default (): { app: AppConfig } => ({
  app: {
    nodeEnv: (process.env.NODE_ENV as AppConfig['nodeEnv']) ?? 'development',
    port: parseInt(process.env.PORT ?? '4000', 10),
    webUrl: process.env.WEB_URL ?? 'http://localhost:3000',
  },
});
