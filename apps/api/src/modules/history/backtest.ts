import { isFix, MIN_RECENT_FIXES, RECENT_DAYS } from '../mcp/past-fixes';
import { isTestPath } from '../scans/pipeline/cleanup/paths';
import { isSkippedPath, languageOf } from '../scans/pipeline/languages';

/**
 * "Would have caught": replay a repo's own history and show what the
 * fixed-before warning would have said on each past change, and what
 * happened next. Every number is shown, including false alarms and misses,
 * because a catch count alone means nothing if the warning fires everywhere.
 *
 * For each merged change (oldest first), using only the history before it:
 *   flagged     a source file it touched had 2+ bug fixes in the prior 180 days
 *   needed fix  another bug fix touched one of its source files within 60 days
 *
 *   caught       flagged, and a later fix touched a flagged file
 *   false alarm  flagged, and no later fix touched a flagged file
 *   missed       not flagged, but a later fix touched one of its files
 *
 * A later fix in the same file is not proof this change caused the bug; the
 * page says "needed a bug fix in the same file", never "caused".
 */
export interface HistoryChange {
  title: string;
  paths: string[];
  at: Date;
  /** PR number, when the change came from a pull request. */
  pr?: number;
}

/** Days after a change in which a fix counts (the window the 2.7x used). */
export const LOOKAHEAD_DAYS = 60;
/** Oldest history used only to know past fixes, not scored itself. */
export const WARMUP_DAYS = 60;
/** Fewer scored changes than this and the numbers are noise. */
export const MIN_SCORED = 20;

const DAY = 24 * 3600 * 1000;

export interface BacktestExample {
  title: string;
  pr: number | null;
  at: string;
  /** Files the warning named (caught) or the files later fixed (missed). */
  paths: string[];
  /** The later fix. */
  fix: { title: string; pr: number | null; at: string };
}

export type BacktestReport =
  | {
      status: 'ready';
      /** Scored changes merged between these dates. */
      from: string;
      to: string;
      scored: number;
      flagged: number;
      caught: number;
      falseAlarms: number;
      missed: number;
      /** Unflagged changes that needed no fix. */
      quiet: number;
      /** caught / flagged. */
      flaggedFixRate: number;
      /** missed / unflagged. */
      unflaggedFixRate: number;
      caughtExamples: BacktestExample[];
      missedExamples: BacktestExample[];
    }
  | {
      status: 'not-enough-history';
      scored: number;
      needed: number;
      /** How far back the stored history goes. */
      oldest: string | null;
    };

export function isBacktestSource(path: string): boolean {
  return !isSkippedPath(path) && !isTestPath(path) && !!languageOf(path);
}

export function backtest(
  history: HistoryChange[],
  now = new Date(),
  examples = 5,
): BacktestReport {
  const changes = history
    .map((c) => ({ ...c, paths: c.paths.filter(isBacktestSource) }))
    .filter((c) => c.paths.length)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const oldest = changes[0]?.at ?? null;
  const fixes = changes.filter((c) => isFix(c.title));

  const start = oldest ? oldest.getTime() + WARMUP_DAYS * DAY : Infinity;
  const end = now.getTime() - LOOKAHEAD_DAYS * DAY;
  const scored = changes.filter(
    (c) => c.at.getTime() >= start && c.at.getTime() <= end,
  );
  if (scored.length < MIN_SCORED) {
    return {
      status: 'not-enough-history',
      scored: scored.length,
      needed: MIN_SCORED,
      oldest: oldest?.toISOString() ?? null,
    };
  }

  let flagged = 0;
  let caught = 0;
  let missed = 0;
  const caughtExamples: BacktestExample[] = [];
  const missedExamples: BacktestExample[] = [];
  for (const c of scored) {
    const t = c.at.getTime();
    const warned = c.paths.filter(
      (p) =>
        fixes.filter(
          (f) =>
            f.at.getTime() < t &&
            f.at.getTime() >= t - RECENT_DAYS * DAY &&
            f.paths.includes(p),
        ).length >= MIN_RECENT_FIXES,
    );
    const nextFix = (paths: string[]) =>
      fixes.find(
        (f) =>
          f !== c &&
          f.at.getTime() > t &&
          f.at.getTime() <= t + LOOKAHEAD_DAYS * DAY &&
          f.paths.some((p) => paths.includes(p)),
      );
    if (warned.length) {
      flagged++;
      const fix = nextFix(warned);
      if (fix) {
        caught++;
        caughtExamples.push(example(c, warned, fix));
      }
    } else {
      const fix = nextFix(c.paths);
      if (fix) {
        missed++;
        missedExamples.push(
          example(
            c,
            c.paths.filter((p) => fix.paths.includes(p)),
            fix,
          ),
        );
      }
    }
  }
  const unflagged = scored.length - flagged;
  const newest = (xs: BacktestExample[]) =>
    xs.sort((a, b) => b.at.localeCompare(a.at)).slice(0, examples);
  return {
    status: 'ready',
    from: scored[0].at.toISOString(),
    to: scored[scored.length - 1].at.toISOString(),
    scored: scored.length,
    flagged,
    caught,
    falseAlarms: flagged - caught,
    missed,
    quiet: unflagged - missed,
    flaggedFixRate: flagged ? caught / flagged : 0,
    unflaggedFixRate: unflagged ? missed / unflagged : 0,
    caughtExamples: newest(caughtExamples),
    missedExamples: newest(missedExamples),
  };
}

function example(
  c: HistoryChange,
  paths: string[],
  fix: HistoryChange,
): BacktestExample {
  return {
    title: c.title,
    pr: c.pr ?? null,
    at: c.at.toISOString(),
    paths: paths.slice(0, 3),
    fix: { title: fix.title, pr: fix.pr ?? null, at: fix.at.toISOString() },
  };
}
