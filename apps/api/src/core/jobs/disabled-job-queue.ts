import { Logger } from '@nestjs/common';

import type {
  EnqueueOptions,
  JobName,
  JobPayloads,
  JobQueue,
} from './jobs.types';

/**
 * Used when background jobs are switched off (tests, JOBS_ENABLED=false).
 * Enqueued work is remembered (handy in tests) but never executed; scans stay
 * QUEUED and are picked up once a real queue starts.
 */
export class DisabledJobQueue implements JobQueue {
  readonly enabled = false;
  readonly enqueued: {
    name: JobName;
    data: unknown;
    options: EnqueueOptions;
  }[] = [];
  private readonly logger = new Logger('Jobs');

  enqueue<N extends JobName>(
    name: N,
    data: JobPayloads[N],
    options: EnqueueOptions,
  ): Promise<string | null> {
    this.enqueued.push({ name, data, options });
    this.logger.debug(`Jobs disabled: not running ${name}`);
    return Promise.resolve(null);
  }

  process(): Promise<void> {
    return Promise.resolve();
  }
}
