export interface LineRange {
  start: number;
  end: number;
}

/**
 * Line ranges a diff touches on the new side of the file, from the unified
 * diff hunk headers: "@@ -12,7 +12,9 @@" → lines 12–20. Pure deletions
 * ("+12,0") touch no new lines and are skipped.
 */
export function parseHunkRanges(patch: string | undefined | null): LineRange[] {
  if (!patch) return [];
  const ranges: LineRange[] = [];
  const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;
  let match: RegExpExecArray | null;
  while ((match = header.exec(patch))) {
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    if (count > 0) ranges.push({ start, end: start + count - 1 });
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
