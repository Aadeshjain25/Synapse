/**
 * Every background job Synapse runs, with its payload. Payloads hold ids only;
 * workers always re-read current state from the database.
 */
export interface JobPayloads {
  /** Run the scan pipeline for one Scan row. */
  'scan-run': { scanId: string };
  /** Sync a repository's GitHub history (PRs, reviews, commits, issues). */
  'history-sync': { repositoryId: string; full?: boolean };
  /** Sync one pull request (webhook: opened, edited, merged…). */
  'history-sync-pr': { repositoryId: string; number: number };
  /** Post or update the PR bot's comment on one pull request. */
  'pr-review': { repositoryId: string; number: number };
  /** Answer an `@synapse` comment on a pull request (issue or review thread). */
  'pr-chat': {
    repositoryId: string;
    number: number;
    commentId: string;
    kind: 'issue' | 'review';
  };
}

export type JobName = keyof JobPayloads;

export interface EnqueueOptions {
  /**
   * Deduplication key: at most one waiting and one running job per key
   * (e.g. the scan id or repository id). Required so policies never lump
   * unrelated jobs together.
   */
  singletonKey: string;
  /** Delay before the job becomes available. */
  startAfterSeconds?: number;
}

export interface WorkerOptions {
  /** Retries after a failure (handlers that record their own failure should use 0). */
  retryLimit?: number;
  /** Seconds before a running job is considered stuck. */
  expireInSeconds?: number;
}

export type JobHandler<N extends JobName> = (
  data: JobPayloads[N],
) => Promise<void>;

/**
 * The only thing the rest of the app knows about the queue. Today it's backed
 * by pg-boss (Postgres); swapping to BullMQ/Redis later only changes the
 * provider in JobsModule.
 */
export interface JobQueue {
  /** False when jobs are switched off (tests, JOBS_ENABLED=false, or startup failed). */
  readonly enabled: boolean;
  enqueue<N extends JobName>(
    name: N,
    data: JobPayloads[N],
    options: EnqueueOptions,
  ): Promise<string | null>;
  /** Register the worker for a job. Jobs run one at a time per worker. */
  process<N extends JobName>(
    name: N,
    handler: JobHandler<N>,
    options?: WorkerOptions,
  ): Promise<void>;
}

export const JOB_QUEUE = Symbol('JOB_QUEUE');
