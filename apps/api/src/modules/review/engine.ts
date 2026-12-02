import { parseUnifiedDiff, type DiffFile } from '../mcp/diff';
import { buildFileInput, isTestFile, type FileReviewInput } from './context';
import {
  ALL_ON,
  DEFAULT_LIMITS,
  type ReviewFlags,
  type ReviewLimits,
  type ReviewModels,
} from './flags';
import { droppedGuards } from './guards';
import {
  QuotaExhaustedError,
  BudgetExceededError,
  type LlmClient,
} from './llm';
import { pastFixFindings, recentFixNote } from './past-fix-memory';
import { CostMeter } from './pricing';
import {
  finderPrompt,
  specialistPrompt,
  verifierPrompt,
  wholePrPrompt,
  type PrInfo,
} from './prompts';
import { routeRisk } from './risk';
import type { ReviewSource } from './source';
import type { ReviewFinding, ReviewResult, Severity } from './types';

export interface ReviewRequest {
  pr: PrInfo;
  /** Unified diff text, or already-parsed files. */
  diff: string | DiffFile[];
  source: ReviewSource;
  llm: LlmClient;
  models: ReviewModels;
  flags?: ReviewFlags;
  limits?: ReviewLimits;
  meter?: CostMeter;
  /** Paths to skip (.synapse.yml ignore). */
  ignore?: (path: string) => boolean;
  /** Drop findings below this severity (.synapse.yml). */
  minSeverity?: Severity;
  /**
   * Re-review: only these new-side lines count as changed (lines pushed
   * since the last review). Findings elsewhere are dropped.
   */
  onlyLines?: Map<string, Set<number>>;
}

export const SEVERITY_RANK: Record<Severity, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/** Never reviewed: lockfiles, generated, binary-ish, snapshots. */
const SKIP =
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|Gemfile\.lock|poetry\.lock|go\.sum|Cargo\.lock|composer\.lock|uv\.lock)$|\.(min\.(js|css)|map|snap|svg|png|jpe?g|gif|ico|webp|pdf|woff2?|ttf|eot|lock)$|(^|\/)(dist|build|vendor|node_modules|__generated__|generated)\//;

export function reviewable(
  diff: DiffFile,
  ignore?: (p: string) => boolean,
): boolean {
  const path = diff.newPath ?? diff.oldPath ?? '';
  if (!path || SKIP.test(path)) return false;
  if (ignore?.(path)) return false;
  return (
    diff.status !== 'removed' &&
    (diff.added.length > 0 || diff.removed.length > 0)
  );
}

export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

const SEVERITIES = new Set(['high', 'medium', 'low']);

/** Model output → findings for `file` (or any file in a whole-PR answer). */
export function toFindings(
  raw: unknown,
  origin: ReviewFinding['origin'],
  defaultFile: string | null,
  max: number,
): ReviewFinding[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === 'object' &&
        Array.isArray((raw as { issues?: unknown }).issues)
      ? (raw as { issues: unknown[] }).issues
      : [];
  const out: ReviewFinding[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const issue = typeof o.issue === 'string' ? o.issue.trim() : '';
    const file = typeof o.file === 'string' && o.file ? o.file : defaultFile;
    let line = Number(o.line);
    let quote = typeof o.quote === 'string' ? o.quote : '';
    // Models sometimes put the code in "line": keep it as the quote and let
    // checkQuote find the line number.
    if (!Number.isFinite(line) && typeof o.line === 'string') {
      const lead = /^\s*(\d+)\b/.exec(o.line);
      if (lead) line = Number(lead[1]);
      else {
        quote ||= o.line;
        line = 0;
      }
    }
    if (!issue || !file || !Number.isFinite(line)) continue;
    const severity = SEVERITIES.has(String(o.severity))
      ? (o.severity as Severity)
      : 'medium';
    out.push({
      file: file.replace(/^[ab]\//, ''),
      line: Math.max(1, Math.round(line)),
      quote,
      issue,
      severity,
      origin,
      category: typeof o.category === 'string' ? o.category : undefined,
      suggestion:
        typeof o.suggestion === 'string' && o.suggestion.trim()
          ? o.suggestion
          : undefined,
    });
    if (out.length >= max) break;
  }
  return out;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The verifier's deterministic half: the quoted line must exist in the new
 * file. A finding whose line number is off but whose quote is found nearby
 * (or once elsewhere in the file) is moved to the right line.
 */
export function checkQuote(
  f: ReviewFinding,
  input: FileReviewInput | undefined,
): ReviewFinding | null {
  if (!input) return null;
  const lines = input.newLines.length
    ? input.newLines
    : input.diff.added.reduce<string[]>(
        (acc, a) => ((acc[a.line - 1] = a.text), acc),
        [],
      );
  const quote = squash(
    f.quote.replace(/^\s*\d+\s*[+ ]\s/, '').replace(/^[+-]\s?/, ''),
  );
  if (!quote || quote.length < 3) {
    // No quote: accept only if the line is a changed line.
    return input.diff.added.some((a) => a.line === f.line)
      ? { ...f, quote: lines[f.line - 1]?.trim() ?? '' }
      : null;
  }
  const matches = (i: number) => {
    const l = lines[i];
    if (l === undefined) return false;
    const s = squash(l);
    return (
      !!s &&
      (s === quote || s.includes(quote) || (quote.includes(s) && s.length > 8))
    );
  };
  for (let d = 0; d <= 6; d++) {
    for (const i of [f.line - 1 - d, f.line - 1 + d])
      if (matches(i)) return { ...f, line: i + 1, quote: lines[i].trim() };
  }
  const all = lines.map((_, i) => i).filter(matches);
  if (all.length >= 1 && all.length <= 3) {
    const nearest = all.sort(
      (a, b) => Math.abs(a - f.line) - Math.abs(b - f.line),
    )[0];
    return { ...f, line: nearest + 1, quote: lines[nearest].trim() };
  }
  // Removed-code findings (past fix, dropped guard) quote what was there.
  if (f.origin === 'past-fix' || f.origin === 'dropped-guard') return f;
  return null;
}

/** Same file, lines within 3 and similar words: keep the first (more severe). */
export function dedupe(findings: ReviewFinding[]): ReviewFinding[] {
  const words = (s: string) =>
    new Set(s.toLowerCase().match(/[a-z_]{4,}/g) ?? []);
  const kept: ReviewFinding[] = [];
  for (const f of findings) {
    const w = words(f.issue);
    const dup = kept.some((k) => {
      if (k.file !== f.file || Math.abs(k.line - f.line) > 3) return false;
      const kw = words(k.issue);
      const common = [...w].filter((x) => kw.has(x)).length;
      return (
        common / Math.max(1, Math.min(w.size, kw.size)) > 0.5 ||
        k.line === f.line
      );
    });
    if (!dup) kept.push(f);
  }
  return kept;
}

/** Specialists see the diff plus the first part of the context (bodies come first). */
const SPECIALIST_CONTEXT_TOKENS = 8_000;

export function trimContext(
  input: FileReviewInput,
  tokens: number,
): FileReviewInput {
  const max = tokens * 4;
  return input.context.length <= max
    ? input
    : { ...input, context: `${input.context.slice(0, max)}\n… (cut)` };
}

const bySeverity = (a: ReviewFinding, b: ReviewFinding) =>
  SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];

/** Riskiest, biggest non-test files first. */
function rankFiles(files: DiffFile[]): DiffFile[] {
  return [...files].sort((a, b) => {
    const pa = a.newPath ?? a.oldPath ?? '';
    const pb = b.newPath ?? b.oldPath ?? '';
    const ta = Number(isTestFile(pa));
    const tb = Number(isTestFile(pb));
    if (ta !== tb) return ta - tb;
    return (
      b.added.length + b.removed.length - (a.added.length + a.removed.length)
    );
  });
}

/**
 * One review: context per file → past-fix and dropped-guard checks →
 * finder (per file) → security / concurrency specialists on risky files →
 * verifier → top findings. Each stage is switched by `flags`.
 */
export async function reviewPullRequest(
  req: ReviewRequest,
): Promise<ReviewResult> {
  const started = Date.now();
  const flags = req.flags ?? ALL_ON;
  const limits = req.limits ?? DEFAULT_LIMITS;
  const meter = req.meter ?? new CostMeter();
  const errors: string[] = [];
  const parsed =
    typeof req.diff === 'string' ? parseUnifiedDiff(req.diff) : req.diff;
  const candidates = parsed.filter((d) => reviewable(d, req.ignore));
  const chosen = rankFiles(candidates).slice(0, limits.maxFiles);
  const skippedFiles = candidates
    .filter((d) => !chosen.includes(d))
    .map((d) => d.newPath ?? d.oldPath ?? '');
  const pr: PrInfo = {
    ...req.pr,
    files: req.pr.files?.length
      ? req.pr.files
      : parsed.map((d) => d.newPath ?? d.oldPath ?? ''),
  };

  const call = async (model: string, prompt: string): Promise<unknown> => {
    try {
      const a = await req.llm.complete(model, prompt);
      meter.add(model, a.inputTokens, a.outputTokens, a.cached);
      return a.json;
    } catch (error) {
      if (
        error instanceof QuotaExhaustedError ||
        error instanceof BudgetExceededError
      )
        throw error;
      errors.push(String((error as Error).message ?? error).slice(0, 200));
      return null;
    }
  };

  // 1. Context per file (also used with REVIEW_CONTEXT off: diff ±25 lines).
  // The PR's context budget is shared: a 3-file PR gets 30k per file, a
  // 25-file PR ~5k per file (never under 4k).
  const perFileBudget = Math.min(
    limits.contextTokens,
    Math.max(
      4_000,
      Math.floor(limits.prContextTokens / Math.max(1, chosen.length)),
    ),
  );
  const inputs = await mapLimit(chosen, 4, (d) =>
    buildFileInput(req.source, d, {
      enabled: flags.context,
      tokenBudget: perFileBudget,
    }).catch((e) => {
      errors.push(`context ${d.newPath}: ${String(e).slice(0, 120)}`);
      return buildFileInput(req.source, d, { enabled: false, tokenBudget: 0 });
    }),
  );
  const byPath = new Map(inputs.map((i) => [i.path, i]));
  const found: ReviewFinding[] = [];

  // 2. History and guards (deterministic).
  if (flags.pastFixes) {
    for (const input of inputs) {
      try {
        const note = await recentFixNote(req.source, input);
        if (note) input.notes.push(note);
        found.push(...(await pastFixFindings(req.source, input)));
      } catch (e) {
        errors.push(`past-fix ${input.path}: ${String(e).slice(0, 120)}`);
      }
    }
  }
  if (flags.droppedGuards)
    for (const input of inputs) found.push(...droppedGuards(input));

  // 3. Finder.
  const reviewInputs = inputs.filter((i) => i.diff.added.length > 0);
  if (flags.perFile) {
    const perFile = await mapLimit(
      reviewInputs,
      limits.concurrency,
      async (input) =>
        toFindings(
          await call(
            req.models.finder,
            finderPrompt(pr, input, limits.issuesPerFile),
          ),
          'finder',
          input.path,
          limits.issuesPerFile,
        ),
    );
    found.push(...perFile.flat());
  } else if (reviewInputs.length) {
    const max = Math.max(8, limits.maxFindings + 4);
    found.push(
      ...toFindings(
        await call(req.models.finder, wholePrPrompt(pr, reviewInputs, max)),
        'finder',
        null,
        max,
      ),
    );
  }

  // 4. Specialists on risky files.
  const risky = { security: [] as string[], concurrency: [] as string[] };
  const passes: { kind: 'security' | 'concurrency'; input: FileReviewInput }[] =
    [];
  for (const input of reviewInputs) {
    const risk = routeRisk(input);
    if (risk.security && !isTestFile(input.path))
      risky.security.push(input.path);
    if (risk.concurrency && !isTestFile(input.path))
      risky.concurrency.push(input.path);
    const count = (k: string) => passes.filter((p) => p.kind === k).length;
    // Files are ranked riskiest/biggest first; each pass takes the top few.
    if (
      flags.securityPass &&
      risk.security &&
      !isTestFile(input.path) &&
      count('security') < limits.maxSpecialistFiles
    )
      passes.push({ kind: 'security', input });
    if (
      flags.concurrencyPass &&
      risk.concurrency &&
      !isTestFile(input.path) &&
      count('concurrency') < limits.maxSpecialistFiles
    )
      passes.push({ kind: 'concurrency', input });
  }
  const special = await mapLimit(
    passes,
    limits.concurrency,
    async ({ kind, input }) =>
      toFindings(
        await call(
          req.models.finder,
          specialistPrompt(
            kind,
            pr,
            trimContext(input, SPECIALIST_CONTEXT_TOKENS),
            3,
          ),
        ),
        kind,
        input.path,
        3,
      ),
  );
  found.push(...special.flat());

  // Findings must be about files in this PR.
  const inPr = found.filter((f) => byPath.has(f.file));
  const stats = {
    changedFiles: parsed.length,
    reviewedFiles: inputs.length,
    skippedFiles,
    candidates: inPr.length,
    afterQuoteCheck: inPr.length,
    kept: 0,
    contextTokens: inputs.reduce((s, i) => s + i.contextTokens, 0),
    riskyFiles: risky,
    errors,
    ms: 0,
  };

  // 5. Verifier.
  let final: ReviewFinding[];
  if (flags.verifier) {
    const quoted = dedupe(
      inPr
        .map((f) => checkQuote(f, byPath.get(f.file)))
        .filter((f): f is ReviewFinding => !!f)
        .sort(bySeverity),
    );
    stats.afterQuoteCheck = quoted.length;
    if (quoted.length) {
      const prompt = verifierPrompt(pr, inputs, quoted.slice(0, 40));
      let answer = await call(req.models.verifier, prompt);
      // Verifier model down (503s): ask the finder model once instead.
      if (
        !Array.isArray((answer as { keep?: unknown })?.keep) &&
        req.models.finder !== req.models.verifier
      )
        answer = await call(req.models.finder, prompt);
      const keep = (answer as { keep?: unknown })?.keep;
      if (Array.isArray(keep)) {
        const picked: { f: ReviewFinding; confidence: number }[] = [];
        for (const k of keep) {
          const id = Number(
            typeof k === 'object' && k ? (k as { id?: unknown }).id : k,
          );
          const f = quoted[id];
          if (!f) continue;
          const confidence = Number(
            (k as { confidence?: unknown })?.confidence ?? 1,
          );
          if (confidence < limits.minConfidence) continue;
          const rawSev = (k as { severity?: unknown })?.severity;
          const sev = typeof rawSev === 'string' ? rawSev : '';
          picked.push({
            f: SEVERITIES.has(sev) ? { ...f, severity: sev as Severity } : f,
            confidence,
          });
        }
        final = picked
          .sort(
            (a, b) =>
              SEVERITY_RANK[b.f.severity] - SEVERITY_RANK[a.f.severity] ||
              b.confidence - a.confidence,
          )
          .map((p) => p.f);
      } else {
        // No verifier at all: only high-severity findings, at most 3.
        final = quoted.filter((f) => f.severity === 'high').slice(0, 3);
      }
    } else final = [];
  } else {
    final = dedupe([...inPr].sort(bySeverity));
  }

  if (req.onlyLines) {
    final = final.filter((f) => {
      const lines = req.onlyLines!.get(f.file);
      return !!lines && [...lines].some((l) => Math.abs(l - f.line) <= 3);
    });
  }
  if (req.minSeverity)
    final = final.filter(
      (f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[req.minSeverity!],
    );
  final = final.slice(0, limits.maxFindings);
  stats.kept = final.length;
  stats.ms = Date.now() - started;
  return { findings: final, cost: meter.summary(), stats };
}
