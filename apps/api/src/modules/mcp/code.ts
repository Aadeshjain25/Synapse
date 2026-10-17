/**
 * Small, pure helpers that turn source lines into compact text for AI agents:
 * one function instead of a whole file, a file's outline, signatures and the
 * few lines that matter for a task. Fewer lines in the agent's context means
 * fewer tokens per request.
 */

/** Longest snippet `read_code` returns before switching to an outline. */
export const MAX_SNIPPET_LINES = 120;
const MAX_LINE_CHARS = 160;

const clip = (text: string, max = MAX_LINE_CHARS) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const isComment = (line: string) => /^\s*(\/\/|\/\*|\*|\*\/)/.test(line);
const isDecorator = (line: string) => /^\s*@[\w.]+/.test(line);

/**
 * The declaration line of a symbol starting at `startLine` (1-based), without
 * decorators, comments or the body: `async refresh(@Req() req: Request)`.
 * Joins up to three lines when the parameter list wraps.
 */
export function signatureOf(lines: string[], startLine: number): string {
  let i = startLine - 1;
  while (
    i < lines.length - 1 &&
    i < startLine + 15 &&
    (isDecorator(lines[i]) || isComment(lines[i]) || !lines[i].trim())
  ) {
    // A decorator whose arguments span lines: skip to the line closing it.
    if (isDecorator(lines[i])) {
      let depth = 0;
      for (;;) {
        for (const ch of lines[i]) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
        }
        if (depth <= 0 || i >= lines.length - 1) break;
        i++;
      }
    }
    i++;
  }
  const parts: string[] = [];
  for (let j = i; j < Math.min(lines.length, i + 3); j++) {
    parts.push(lines[j].trim());
    if (/[{;]\s*$|=>|^\s*\}/.test(lines[j]) || /\)\s*(:[^=]+)?$/.test(lines[j]))
      break;
  }
  const joined = parts
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*\{\s*$/, '')
    .replace(/\s*=>\s*\{?$/, ' =>')
    .trim();
  return clip(joined);
}

/** Lines `start`–`end` with line numbers, common indentation removed. */
export function numbered(lines: string[], start: number, end: number): string {
  const slice = lines.slice(start - 1, end);
  const indents = slice
    .filter((l) => l.trim())
    .map((l) => /^\s*/.exec(l)?.[0].length ?? 0);
  const cut = indents.length ? Math.min(...indents) : 0;
  const width = String(end).length;
  return slice
    .map((l, k) => {
      const n = String(start + k).padStart(width, ' ');
      const body = l.slice(cut).trimEnd();
      return body ? `${n}  ${clip(body, 200)}` : n;
    })
    .join('\n');
}

export interface OutlineSymbol {
  qualifiedName: string;
  kind: string;
  startLine: number;
  endLine: number;
  exported: boolean;
  usedBy: number;
}

/**
 * A file's declarations, nested by class, each with its signature and line
 * range: what an agent needs to decide which lines to read, in a few
 * hundred tokens instead of thousands.
 */
export function outline(
  symbols: OutlineSymbol[],
  lines: string[] | null,
): string[] {
  const sorted = [...symbols].sort(
    (a, b) => a.startLine - b.startLine || b.endLine - a.endLine,
  );
  return sorted.map((s) => {
    const depth = s.qualifiedName.split('.').length - 1;
    const range =
      s.endLine > s.startLine
        ? `L${s.startLine}-${s.endLine}`
        : `L${s.startLine}`;
    const sig = lines ? signatureOf(lines, s.startLine) : '';
    const meta = [
      s.exported ? 'exported' : '',
      s.usedBy ? `used by ${s.usedBy}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const label = sig || `${s.kind.toLowerCase()} ${s.qualifiedName}`;
    return `${'  '.repeat(depth)}${range}  ${label}${meta ? `  · ${meta}` : ''}`;
  });
}

/**
 * Up to `max` lines inside a symbol that mention one of the task's words
 * (skipping its first line, which the signature already shows).
 */
export function keyLines(
  lines: string[],
  startLine: number,
  endLine: number,
  words: string[],
  max = 2,
): { line: number; text: string }[] {
  const wanted = words.filter((w) => w.length >= 4).map((w) => w.toLowerCase());
  if (!wanted.length) return [];
  const out: { line: number; text: string }[] = [];
  for (let n = startLine + 1; n <= Math.min(endLine, lines.length); n++) {
    const text = lines[n - 1];
    if (!text.trim() || isComment(text)) continue;
    const lower = text.toLowerCase();
    if (wanted.some((w) => lower.includes(w))) {
      out.push({ line: n, text: clip(text.trim(), 140) });
      if (out.length >= max) break;
    }
  }
  return out;
}

/** The trimmed text of one line (1-based), or '' when out of range. */
export function lineAt(lines: string[] | null, line: number): string {
  const text = lines?.[line - 1]?.trim() ?? '';
  return clip(text, 140);
}
