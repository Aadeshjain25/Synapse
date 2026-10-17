import type { GithubInstallation, Repository, Scan } from '@prisma/client';

import type { ExtractedFile } from './archive';
import type { CodeGraph } from './graph/build-graph';

/**
 * Shared state passed through the scan pipeline. Each step reads what earlier
 * steps produced and adds its own results. Nothing here outlives the job.
 */
export interface ScanContext {
  readonly scan: Scan;
  readonly repository: Repository & { installation: GithubInstallation | null };
  /** Counts saved to scans.stats when the scan succeeds. */
  readonly stats: Record<string, number>;
  /** Commit the scan is pinned to (set by the fetch step). */
  commitSha?: string;
  /** Source files with their database ids (set by the fetch step). */
  files?: (ExtractedFile & { id: string })[];
  /** tsconfig/jsconfig/package.json contents by path, for import resolution. */
  configs?: Map<string, string>;
  /** The resolved code graph (set by the parse step). */
  graph?: CodeGraph;
}

/** One stage of the pipeline (fetch → parse → analyse). Throwing fails the scan. */
export interface ScanStep {
  readonly name: string;
  run(context: ScanContext): Promise<void>;
}

/** Injection token for the ordered list of steps. */
export const SCAN_STEPS = Symbol('SCAN_STEPS');

/** An error whose message is safe and useful to show to users as-is. */
export class ScanError extends Error {}
