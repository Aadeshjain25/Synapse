/**
 * Every part of the review engine sits behind its own switch, so the
 * benchmark can measure each one on and off. Env vars (REVIEW_* = 0/1,
 * true/false, on/off); unset = on.
 */
export interface ReviewFlags {
  /** REVIEW_CONTEXT: function bodies, callers, callee signatures, tests. Off: diff ±25 lines. */
  context: boolean;
  /** REVIEW_PER_FILE: one finder call per changed file. Off: one call for the whole PR. */
  perFile: boolean;
  /** REVIEW_VERIFIER: quote check + verifier call. Off: finder output by severity, capped. */
  verifier: boolean;
  /** REVIEW_SECURITY_PASS: extra checklist call on security-sensitive files. */
  securityPass: boolean;
  /** REVIEW_CONCURRENCY_PASS: extra checklist call on async-heavy files. */
  concurrencyPass: boolean;
  /** REVIEW_PAST_FIXES: blame-based "removes the fix from #X" + recent-fix notes. */
  pastFixes: boolean;
  /** REVIEW_DROPPED_GUARDS: removed permission checks, validations, early returns. */
  droppedGuards: boolean;
}

export const FLAG_ENV: Record<keyof ReviewFlags, string> = {
  context: 'REVIEW_CONTEXT',
  perFile: 'REVIEW_PER_FILE',
  verifier: 'REVIEW_VERIFIER',
  securityPass: 'REVIEW_SECURITY_PASS',
  concurrencyPass: 'REVIEW_CONCURRENCY_PASS',
  pastFixes: 'REVIEW_PAST_FIXES',
  droppedGuards: 'REVIEW_DROPPED_GUARDS',
};

export const ALL_ON: ReviewFlags = {
  context: true,
  perFile: true,
  verifier: true,
  securityPass: true,
  concurrencyPass: true,
  pastFixes: true,
  droppedGuards: true,
};

export function parseSwitch(
  value: string | undefined,
  fallback = true,
): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return !/^(0|false|off|no)$/i.test(value.trim());
}

export function flagsFromEnv(
  env: Record<string, string | undefined> = process.env,
): ReviewFlags {
  const flags = { ...ALL_ON };
  for (const key of Object.keys(FLAG_ENV) as (keyof ReviewFlags)[])
    flags[key] = parseSwitch(env[FLAG_ENV[key]]);
  return flags;
}

/** "all on" or "verifier off, context off" for logs and file names. */
export function describeFlags(flags: ReviewFlags): string {
  const off = (Object.keys(flags) as (keyof ReviewFlags)[]).filter(
    (k) => !flags[k],
  );
  return off.length ? off.map((k) => `${FLAG_ENV[k]}=0`).join(' ') : 'all on';
}

export interface ReviewModels {
  /** FINDER_MODEL: per-file finder and the specialist passes. */
  finder: string;
  /** VERIFIER_MODEL: one call per PR. */
  verifier: string;
}

export function modelsFromEnv(
  env: Record<string, string | undefined> = process.env,
): ReviewModels {
  return {
    finder: env.FINDER_MODEL?.trim() || 'gemini-3.5-flash-lite',
    verifier: env.VERIFIER_MODEL?.trim() || 'gemini-3.1-flash-lite',
  };
}

/**
 * Engine limits. The verifier bar (`minConfidence`) is the noise knob: raise
 * it when comments/PR > 5 or precision < 0.45 on the benchmark.
 */
export interface ReviewLimits {
  /** Context budget per changed file, in tokens (~4 chars each). */
  contextTokens: number;
  issuesPerFile: number;
  /** Findings kept after the verifier. */
  maxFindings: number;
  /** Verifier keeps a finding only at or above this confidence (0-1). */
  minConfidence: number;
  /** Changed files reviewed per PR, riskiest first. */
  maxFiles: number;
  /**
   * Context tokens for the whole PR, shared by its files (each still capped
   * at contextTokens). Keeps a 25-file PR under the ₹5/review budget.
   */
  prContextTokens: number;
  /** Files given a security/concurrency pass per PR. */
  maxSpecialistFiles: number;
  /** Parallel finder calls. */
  concurrency: number;
}

export const DEFAULT_LIMITS: ReviewLimits = {
  contextTokens: 30_000,
  issuesPerFile: 4,
  maxFindings: 6,
  minConfidence: 0.6,
  maxFiles: 25,
  prContextTokens: 120_000,
  maxSpecialistFiles: 6,
  concurrency: 4,
};

export function limitsFromEnv(
  env: Record<string, string | undefined> = process.env,
): ReviewLimits {
  const num = (name: string, fallback: number) => {
    const n = Number(env[name]);
    return Number.isFinite(n) && env[name]?.trim() ? n : fallback;
  };
  return {
    contextTokens: num('REVIEW_CONTEXT_TOKENS', DEFAULT_LIMITS.contextTokens),
    issuesPerFile: num('REVIEW_ISSUES_PER_FILE', DEFAULT_LIMITS.issuesPerFile),
    maxFindings: num('REVIEW_MAX_FINDINGS', DEFAULT_LIMITS.maxFindings),
    minConfidence: num('REVIEW_MIN_CONFIDENCE', DEFAULT_LIMITS.minConfidence),
    maxFiles: num('REVIEW_MAX_FILES', DEFAULT_LIMITS.maxFiles),
    prContextTokens: num(
      'REVIEW_PR_CONTEXT_TOKENS',
      DEFAULT_LIMITS.prContextTokens,
    ),
    maxSpecialistFiles: num(
      'REVIEW_MAX_SPECIALIST_FILES',
      DEFAULT_LIMITS.maxSpecialistFiles,
    ),
    concurrency: num('REVIEW_LLM_CONCURRENCY', DEFAULT_LIMITS.concurrency),
  };
}
