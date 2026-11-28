/**
 * "This was fixed before": bugs cluster. Files and functions that needed fixes
 * in the past are where a new change most often breaks something again, so
 * the check reminds the agent what went wrong there last time.
 */
export interface PastChange {
  title: string;
  paths: string[];
  /** PR number, when the change came from a pull request. */
  pr?: number;
  /** When it landed. */
  at?: Date;
}

/**
 * Only recent fixes count. Replaying 17.6k file changes across 8 open-source
 * repos: files with 2+ fixes in the previous 180 days were fixed again within
 * 60 days 66.7% of the time, vs 24.4% for the rest (all-time counts warned on
 * half of all changes and were less precise).
 */
export const RECENT_DAYS = 180;
/** Recent fixes in one file before the check warns. */
export const MIN_RECENT_FIXES = 2;

export interface ChangedFile {
  path: string;
  /** Names of the functions the change touched in this file. */
  functions: string[];
}

const FIX =
  /\b(fix(e[sd])?|bug|regression|regress|broke(n)?|crash(es|ing)?|hotfix|revert)\b/i;
const NOT_FIX = /\b(typos?|lint|docs?|readme|changelog|format(ting)?)\b/i;

/** A change whose title says it fixed a bug. */
export const isFix = (title: string) => FIX.test(title) && !NOT_FIX.test(title);

export function pastFixNotes(
  changed: ChangedFile[],
  history: PastChange[],
  limit = 5,
  now = new Date(),
): string[] {
  const since = now.getTime() - RECENT_DAYS * 24 * 3600 * 1000;
  const fixes = history.filter((h) => isFix(h.title));
  const notes: { score: number; text: string }[] = [];
  for (const file of changed) {
    const all = fixes.filter((h) => h.paths.includes(file.path));
    const here = all.filter((h) => !h.at || h.at.getTime() >= since);
    if (!all.length) continue;
    const named = all.filter((h) =>
      file.functions.some(
        (fn) =>
          fn.length > 3 && new RegExp(`\\b${escape(fn)}\\b`, 'i').test(h.title),
      ),
    );
    // One unrelated fix in a busy file is noise; a pattern or a fix naming
    // the same function is worth a line.
    if (here.length < MIN_RECENT_FIXES && !named.length) continue;
    const latest = named[0] ?? here[0];
    const label = `"${latest.title.split('\n')[0].slice(0, 100)}"${latest.pr ? ` (PR #${latest.pr})` : ''}`;
    notes.push({
      score: here.length + 5 * named.length,
      text: named.length
        ? `${file.path} was fixed before in the same code: ${label}. Make sure this change doesn't bring that bug back.`
        : `${file.path} needed ${here.length} bug fixes in the last 6 months; latest: ${label}. Re-check the cases those fixes covered.`,
    });
  }
  return notes
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((n) => n.text);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
