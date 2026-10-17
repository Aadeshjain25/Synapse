export interface LineRange {
  start: number;
  end: number;
}

/**
 * Line ranges a diff touches, from the unified diff hunk headers:
 * "@@ -12,7 +12,9 @@".
 * - `new` side (default): lines 12–20 of the new file. Pure deletions
 *   ("+12,0") touch no new lines and are skipped.
 * - `old` side: lines 12–18 of the old file. A pure insertion ("-12,0")
 *   still marks line 12, because code added there changes what surrounds it.
 */
export function parseHunkRanges(
  patch: string | undefined | null,
  side: 'new' | 'old' = 'new',
): LineRange[] {
  if (!patch) return [];
  const ranges: LineRange[] = [];
  const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
  let match: RegExpExecArray | null;
  while ((match = header.exec(patch))) {
    const start = Number(side === 'old' ? match[1] : match[3]);
    const rawCount = side === 'old' ? match[2] : match[4];
    const count = rawCount === undefined ? 1 : Number(rawCount);
    if (count > 0) ranges.push({ start, end: start + count - 1 });
    else if (side === 'old' && start > 0) ranges.push({ start, end: start });
  }
  return ranges;
}

/** One range covering all of them (null if none). */
export function span(ranges: LineRange[]): LineRange | null {
  if (!ranges.length) return null;
  return {
    start: Math.min(...ranges.map((r) => r.start)),
    end: Math.max(...ranges.map((r) => r.end)),
  };
}
