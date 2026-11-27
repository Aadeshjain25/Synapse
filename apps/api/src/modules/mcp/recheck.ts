import type { LineRange } from '../history/patch';
import type { ParsedChange } from '../pr-bot/changed-code';

export interface Recheck {
  path: string;
  name: string;
  line: number;
  changed: number;
  usedBy: number;
}

/**
 * Most bugs land inside the code a change wrote (85% of real bugs traced in
 * our mistake eval were fixed in files the change itself touched), so the
 * check points at the changed functions most worth a second look: the most
 * rewritten ones first, then the most used. Innermost declarations only.
 */
export function recheckFirst(
  parsed: ParsedChange[],
  usedBy: (path: string, qualifiedName: string) => number,
  limit = 3,
): Recheck[] {
  const out: (Recheck & { score: number })[] = [];
  for (const file of parsed) {
    const syms = file.analysis.symbols;
    for (const s of syms) {
      const inner = !syms.some(
        (o) => o !== s && o.startLine >= s.startLine && o.endLine <= s.endLine,
      );
      if (!inner) continue;
      const changed = overlap(file.ranges, s.startLine, s.endLine);
      if (!changed) continue;
      const users = usedBy(file.path, s.qualifiedName);
      out.push({
        path: file.path,
        name: s.qualifiedName,
        line: s.startLine,
        changed,
        usedBy: users,
        score: Math.log1p(changed) + 0.4 * Math.log1p(users),
      });
    }
  }
  if (out.length < 2) return []; // one changed function: nothing to rank
  return out
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map((r) => ({
      path: r.path,
      name: r.name,
      line: r.line,
      changed: r.changed,
      usedBy: r.usedBy,
    }));
}

function overlap(ranges: LineRange[], start: number, end: number): number {
  let n = 0;
  for (const r of ranges) {
    const lo = Math.max(r.start, start);
    const hi = Math.min(r.end, end);
    if (hi >= lo) n += hi - lo + 1;
  }
  return n;
}
