import type { Snapshot } from '../engine';
import { touchedSymbols } from './impact';

/**
 * Which changed function should a reviewer (or the agent) re-check first?
 * Most bugs land inside the code a change touched, so the done-check ranks
 * the changed functions by risk instead of only listing other files.
 */
export interface RiskInput {
  /** NEW line numbers the change wrote, per file (snapshot is AFTER the change). */
  written: Map<string, number[]>;
  /** Past commits before the change: subject + files. */
  history: { title: string; paths: string[] }[];
}

export interface RiskyFunction {
  name: string;
  path: string;
  score: number;
  churn: number;
  callers: number;
  pastFixes: number;
}

const FIX_WORD = /\b(fix(e[sd])?|bug|regression|broke(n)?|crash|hotfix)\b/i;

export function rankChangedFunctions(
  snap: Snapshot,
  input: RiskInput,
): RiskyFunction[] {
  const hits = touchedSymbols(snap, input.written).filter((h) => h.inner);
  const fixesByFile = new Map<string, number>();
  const fixTitles: string[] = [];
  for (const h of input.history) {
    if (!FIX_WORD.test(h.title)) continue;
    fixTitles.push(h.title.toLowerCase());
    for (const p of h.paths) fixesByFile.set(p, (fixesByFile.get(p) ?? 0) + 1);
  }
  const symById = new Map(snap.symbols.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const out: RiskyFunction[] = [];
  for (const h of hits) {
    const sym = symById.get(h.id);
    if (!sym || seen.has(h.id)) continue;
    seen.add(h.id);
    const lines = input.written.get(h.path) ?? [];
    const churn = lines.filter(
      (l) => l >= sym.startLine && l <= sym.endLine,
    ).length;
    const size = Math.max(1, sym.endLine - sym.startLine + 1);
    const callers = snap.callers.get(h.id)?.size ?? 0;
    const name = h.name.toLowerCase();
    const namedInFixes =
      name.length > 3 ? fixTitles.filter((t) => t.includes(name)).length : 0;
    const pastFixes = (fixesByFile.get(h.path) ?? 0) + 3 * namedInFixes;
    const score =
      Math.log1p(churn) +
      0.5 * Math.min(1, churn / size) +
      0.4 * Math.log1p(callers) +
      0.3 * Math.log1p(pastFixes);
    out.push({ name: h.name, path: h.path, score, churn, callers, pastFixes });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}
