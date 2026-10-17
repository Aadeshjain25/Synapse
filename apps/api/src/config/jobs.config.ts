export interface JobsConfig {
  /**
   * Background jobs (scans, history sync). Off in tests by default so e2e runs
   * don't start a queue; on everywhere else unless JOBS_ENABLED=false.
   */
  enabled: boolean;
  /** How often idle workers check for new jobs. Higher = cheaper on a sleeping database. */
  pollIntervalSeconds: number;
  /** Max Postgres connections the queue may open. */
  maxConnections: number;
}

export default (): { jobs: JobsConfig } => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const flag = process.env.JOBS_ENABLED;
  return {
    jobs: {
      enabled: flag ? flag === 'true' : nodeEnv !== 'test',
      pollIntervalSeconds: parseInt(process.env.JOBS_POLL_SECONDS ?? '15', 10),
      maxConnections: parseInt(process.env.JOBS_MAX_CONNECTIONS ?? '3', 10),
    },
  };
};
