import { Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import PgBoss from 'pg-boss';

import type { JobsConfig } from '../../config/jobs.config';
import type {
  EnqueueOptions,
  JobHandler,
  JobName,
  JobPayloads,
  JobQueue,
  WorkerOptions,
} from './jobs.types';

/**
 * pg-boss keeps jobs in its own `pgboss` schema in our Postgres: no extra
 * service, jobs survive restarts, retries and deduplication are built in.
 * Prisma only manages the `public` schema, so the two never collide.
 */
export class PgBossJobQueue
  implements JobQueue, OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger('Jobs');
  private readonly boss: PgBoss;
  private started = false;
  private readonly createdQueues = new Set<string>();
  /** Worker ids per queue, to wake a worker the moment a job is queued. */
  private readonly workers = new Map<string, string>();

  constructor(
    connectionString: string,
    private readonly config: JobsConfig,
  ) {
    this.boss = new PgBoss({
      connectionString,
      max: config.maxConnections,
      application_name: 'synapse-jobs',
      // No cron jobs yet: skip the scheduler's clock checks.
      schedule: false,
      deleteAfterDays: 7,
      // Housekeeping (expire/archive/delete) touches the database: rarely,
      // so a quiet database can scale to zero between runs.
      maintenanceIntervalSeconds: config.maintenanceIntervalSeconds,
    });
    this.boss.on('error', (error) =>
      this.logger.error(`Queue error: ${error.message}`),
    );
  }

  get enabled(): boolean {
    return this.started;
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.boss.start();
      this.started = true;
      this.logger.log('Job queue started (pg-boss)');
    } catch (error) {
      // The API keeps serving requests; scans just stay QUEUED until a restart.
      this.logger.error(
        `Job queue failed to start: ${(error as Error).message}`,
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    await this.boss.stop({ graceful: true, timeout: 20_000 });
  }

  async enqueue<N extends JobName>(
    name: N,
    data: JobPayloads[N],
    options: EnqueueOptions,
  ): Promise<string | null> {
    if (!this.started) return null;
    await this.ensureQueue(name);
    const id = await this.boss.send(name, data, {
      singletonKey: options.singletonKey,
      startAfter: options.startAfterSeconds,
    });
    // Jobs are queued by this same process, so wake the worker now instead
    // of polling the database every few seconds (which keeps a serverless
    // database awake around the clock). Delayed jobs get a timer.
    if (id) this.wake(name, (options.startAfterSeconds ?? 0) * 1000);
    return id;
  }

  async process<N extends JobName>(
    name: N,
    handler: JobHandler<N>,
    options: WorkerOptions = {},
  ): Promise<void> {
    if (!this.started) return;
    await this.ensureQueue(name, options);
    const workerId = await this.boss.work<JobPayloads[N]>(
      name,
      { batchSize: 1, pollingIntervalSeconds: this.config.pollIntervalSeconds },
      async ([job]) => {
        if (job) await handler(job.data);
      },
    );
    this.workers.set(name, workerId);
    this.logger.log(`Worker registered: ${name}`);
  }

  /** Ask a queue's worker to fetch now (or after `delayMs`), skipping its poll wait. */
  private wake(name: string, delayMs = 0): void {
    const id = this.workers.get(name);
    if (!id) return;
    const notify = () => {
      if (this.started) this.boss.notifyWorker(id);
    };
    if (delayMs > 0) setTimeout(notify, delayMs + 1000).unref();
    else notify();
  }

  private async ensureQueue(
    name: string,
    options: WorkerOptions = {},
  ): Promise<void> {
    if (this.createdQueues.has(name)) return;
    await this.boss.createQueue(name, {
      name,
      // At most one waiting + one running job per singletonKey.
      policy: 'stately',
      retryLimit: options.retryLimit ?? 2,
      retryDelay: 30,
      retryBackoff: true,
      expireInSeconds: options.expireInSeconds ?? 15 * 60,
    });
    this.createdQueues.add(name);
  }
}
