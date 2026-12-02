import { isFix, MIN_RECENT_FIXES, RECENT_DAYS } from '../mcp/past-fixes';
import { languageOf } from '../scans/pipeline/languages';

/** Dependency bumps, releases and merges are not bug fixes, whatever they say. */
const HOUSEKEEPING =
  /^(chore|build|ci|release|bump|merge|revert)\b|\b(deps|dependabot|renovate|bump(ed|s)?|upgrade)\b/i;

/** A commit whose title says it fixed a bug (not dependency/release housekeeping). */
export const isBugFix = (title: string) =>
  isFix(title) && !HOUSEKEEPING.test(title);
import type { FileReviewInput } from './context';
import type { CommitNote, ReviewSource } from './source';
import type { ReviewFinding } from './types';

/** Old line → the new-side line at the same spot (for anchoring on removed code). */
export function newLineFor(patch: string, oldTarget: number): number | null {
  let oldLine = 0;
  let newLine = 0;
  let lastAdded: number | null = null;
  for (const line of patch.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) {
      oldLine = Number(h[1]);
      newLine = Number(h[2]);
      lastAdded = null;
      continue;
    }
    if (line.startsWith('+')) {
      lastAdded = newLine;
      newLine++;
    } else if (line.startsWith('-')) {
      if (oldLine === oldTarget) return lastAdded ?? newLine;
      oldLine++;
    } else {
      oldLine++;
      newLine++;
    }
  }
  return null;
}

const TRIVIAL =
  /^\s*([{}()[\];,]*|\/\/.*|#.*|\*.*|import .*|from .* import .*|package .*|require .*|end|else|\}\s*else\s*\{|return;?|pass|break;?)\s*$/;

/**
 * Past-fix memory, two parts:
 * 1. Blame the lines this PR deletes or rewrites, at the base commit. If a
 *    commit whose title says it fixed a bug wrote them, the PR may undo that
 *    fix: "this removes the fix from #X: <title>".
 * 2. "This file needed N fixes recently" goes to the finder as a note.
 */
export async function pastFixFindings(
  source: ReviewSource,
  input: FileReviewInput,
  max = 2,
): Promise<ReviewFinding[]> {
  if (!source.blame || !input.diff.oldPath) return [];
  // Only code: manifests, lockfiles, translations and docs aren't "fixes" to undo.
  const lang = languageOf(input.diff.oldPath);
  if (!lang || lang === 'graphql' || lang === 'prisma') return [];
  const removed = input.diff.removed.filter(
    (r) => !TRIVIAL.test(r.text) && r.text.trim().length > 3,
  );
  if (!removed.length) return [];
  const blamed = await source.blame(
    input.diff.oldPath,
    removed.slice(0, 200).map((r) => r.line),
  );
  const byCommit = new Map<
    string,
    { note: CommitNote; lines: typeof removed }
  >();
  for (const r of removed) {
    const note = blamed.get(r.line);
    if (!note || !isBugFix(note.title)) continue;
    const entry = byCommit.get(note.sha) ?? { note, lines: [] };
    entry.lines.push(r);
    byCommit.set(note.sha, entry);
  }
  const findings: ReviewFinding[] = [];
  const ranked = [...byCommit.values()].sort(
    (a, b) =>
      b.lines.length - a.lines.length ||
      (b.note.at?.getTime() ?? 0) - (a.note.at?.getTime() ?? 0),
  );
  for (const { note, lines } of ranked.slice(0, max)) {
    const first = lines[0];
    const line =
      newLineFor(input.diff.patch, first.line) ??
      input.diff.added[0]?.line ??
      1;
    const ref = note.pr ? `#${note.pr}` : note.sha.slice(0, 8);
    const sample = lines
      .slice(0, 2)
      .map((l) => `\`${l.text.trim().slice(0, 100)}\``)
      .join(', ');
    findings.push({
      file: input.path,
      line,
      quote: (input.newLines[line - 1] ?? '').trim(),
      issue: `This removes or rewrites code added by the fix ${ref}: "${note.title.slice(0, 120)}" (${lines.length} line${lines.length === 1 ? '' : 's'}, e.g. ${sample}). Unless the new code covers the same case, that bug comes back.`,
      severity: 'medium',
      origin: 'past-fix',
      category: 'logic',
    });
  }
  return findings;
}

/** "needed N fixes in the 6 months before this PR" for the finder prompt. */
export async function recentFixNote(
  source: ReviewSource,
  input: FileReviewInput,
): Promise<string | null> {
  if (!source.history || !input.diff.oldPath) return null;
  const history = await source.history(input.diff.oldPath, 60);
  if (!history.length) return null;
  // "Now" is the PR's base, not today: benchmark PRs are older.
  const now = Math.max(...history.map((h) => h.at?.getTime() ?? 0));
  const since = now - RECENT_DAYS * 24 * 3600 * 1000;
  const fixes = history.filter(
    (h) => isBugFix(h.title) && (h.at?.getTime() ?? 0) >= since,
  );
  if (fixes.length < MIN_RECENT_FIXES) return null;
  return `${input.path} needed ${fixes.length} bug fixes in the 6 months before this PR: ${fixes
    .slice(0, 3)
    .map((f) => `"${f.title.slice(0, 90)}"${f.pr ? ` (#${f.pr})` : ''}`)
    .join('; ')}. Re-check the cases those fixes covered.`;
}
