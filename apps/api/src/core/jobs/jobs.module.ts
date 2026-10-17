import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { JobsConfig } from '../../config/jobs.config';
import { DisabledJobQueue } from './disabled-job-queue';
import { JOB_QUEUE, type JobQueue } from './jobs.types';
import { PgBossJobQueue } from './pg-boss-job-queue';

/** Provides the JobQueue everywhere: pg-boss when enabled, a no-op otherwise. */
@Global()
@Module({
  providers: [
    {
      provide: JOB_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService): JobQueue => {
        const jobs = config.getOrThrow<JobsConfig>('jobs');
        if (!jobs.enabled) return new DisabledJobQueue();
        return new PgBossJobQueue(
          config.getOrThrow<string>('DATABASE_URL'),
          jobs,
        );
      },
    },
  ],
  exports: [JOB_QUEUE],
})
export class JobsModule {}
