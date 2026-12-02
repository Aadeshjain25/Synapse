/**
 * Shared shapes of the review engine. One engine serves the PR bot, the MCP
 * and the benchmarks; only the ReviewSource (where code and history come
 * from) and the LlmClient differ between them.
 */

export type Severity = 'high' | 'medium' | 'low';

/** Which part of the engine raised a finding. */
export type FindingOrigin =
  'finder' | 'security' | 'concurrency' | 'past-fix' | 'dropped-guard';

export interface ReviewFinding {
  file: string;
  line: number;
  /** The changed line the finding is about, copied from the new code. */
  quote: string;
  /** What breaks, when, and the impact. */
  issue: string;
  severity: Severity;
  origin: FindingOrigin;
  /** Short replacement for the quoted line(s), when the fix is small. */
  suggestion?: string;
  /** Checklist area: logic, null, async, errors, security, contract, performance. */
  category?: string;
}

export interface CostEntry {
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Cost in INR from the price table (see pricing.ts). */
  inr: number;
  /** Calls answered from the on-disk cache (not billed again). */
  cached: number;
}

export interface ReviewCost {
  byModel: CostEntry[];
  inputTokens: number;
  outputTokens: number;
  inr: number;
  calls: number;
}

export interface ReviewStats {
  changedFiles: number;
  reviewedFiles: number;
  skippedFiles: string[];
  candidates: number;
  afterQuoteCheck: number;
  kept: number;
  contextTokens: number;
  riskyFiles: { security: string[]; concurrency: string[] };
  errors: string[];
  ms: number;
}

export interface ReviewResult {
  findings: ReviewFinding[];
  cost: ReviewCost;
  stats: ReviewStats;
}
