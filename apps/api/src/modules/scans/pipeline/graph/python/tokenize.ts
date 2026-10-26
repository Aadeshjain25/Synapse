/**
 * A small Python tokenizer: enough syntax to find declarations, imports and
 * calls without running Python or installing a parser. Groups tokens into
 * logical lines (brackets and backslashes join physical lines, as in Python)
 * and records each line's indentation, which is how Python marks blocks.
 */

export type PyTokenType = 'name' | 'number' | 'string' | 'op';

export interface PyToken {
  type: PyTokenType;
  /** Source text; for strings, the text between the quotes. */
  value: string;
  /** 1-based line where the token starts. */
  line: number;
}

export interface PyLine {
  /** Indentation width (a tab counts as 8 columns). */
  indent: number;
  tokens: PyToken[];
  /** First and last physical line, 1-based. */
  start: number;
  end: number;
}

export interface PyComment {
  line: number;
  text: string;
}

export interface PyTokens {
  lines: PyLine[];
  comments: PyComment[];
  /** Unterminated strings or brackets. */
  hadErrors: boolean;
}

const OPS = [
  '**=',
  '//=',
  '>>=',
  '<<=',
  '...',
  '->',
  ':=',
  '==',
  '!=',
  '<=',
  '>=',
  '**',
  '//',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '@=',
  '<<',
  '>>',
];
const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);
const NAME_START = /[A-Za-z_À-￿]/;
const NAME_CHAR = /[A-Za-z0-9_À-￿]/;
const STRING_PREFIX = /^(?:[rRuUbBfF]|[rR][bBfF]|[bBfF][rR])$/;

export function tokenizePython(source: string): PyTokens {
  const text = source.replace(/\r\n?/g, '\n');
  const lines: PyLine[] = [];
  const comments: PyComment[] = [];
  let hadErrors = false;

  let i = 0;
  let line = 1;
  let depth = 0;
  let current: PyLine | null = null;
  let atLineStart = true;
  let indent = 0;

  const finish = () => {
    if (current && current.tokens.length) lines.push(current);
    current = null;
  };
  const push = (token: PyToken) => {
    if (!current)
      current = { indent, tokens: [], start: token.line, end: token.line };
    current.tokens.push(token);
    current.end = line;
  };

  while (i < text.length) {
    const ch = text[i];

    if (atLineStart) {
      // Measure indentation of a new logical line.
      let width = 0;
      while (i < text.length && (text[i] === ' ' || text[i] === '\t')) {
        width = text[i] === '\t' ? (Math.floor(width / 8) + 1) * 8 : width + 1;
        i++;
      }
      indent = width;
      atLineStart = false;
      continue;
    }

    if (ch === '\n') {
      line++;
      i++;
      if (depth === 0) {
        finish();
        atLineStart = true;
      }
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\f') {
      i++;
      continue;
    }
    if (ch === '\\' && text[i + 1] === '\n') {
      // Explicit line joining.
      i += 2;
      line++;
      continue;
    }
    if (ch === '#') {
      const endOfLine = text.indexOf('\n', i);
      const stop = endOfLine === -1 ? text.length : endOfLine;
      comments.push({ line, text: text.slice(i + 1, stop) });
      i = stop;
      continue;
    }

    // Strings, with optional prefix (r, b, f, rb, …).
    let prefixEnd = i;
    while (prefixEnd < text.length && /[rRuUbBfF]/.test(text[prefixEnd]))
      prefixEnd++;
    const quote = text[prefixEnd];
    if (
      (quote === '"' || quote === "'") &&
      (prefixEnd === i || STRING_PREFIX.test(text.slice(i, prefixEnd)))
    ) {
      const triple = text.startsWith(quote.repeat(3), prefixEnd);
      const delimiter = triple ? quote.repeat(3) : quote;
      const startLine = line;
      let j = prefixEnd + delimiter.length;
      let closed = false;
      while (j < text.length) {
        const c = text[j];
        if (c === '\\') {
          if (text[j + 1] === '\n') line++;
          j += 2;
          continue;
        }
        if (c === '\n') {
          if (!triple) break; // unterminated single-quoted string
          line++;
        }
        if (text.startsWith(delimiter, j)) {
          closed = true;
          break;
        }
        j++;
      }
      if (!closed) hadErrors = true;
      const body = text.slice(prefixEnd + delimiter.length, j);
      push({ type: 'string', value: body, line: startLine });
      // f-strings: the code inside {…} is code (calls, names), so add it.
      if (/[fF]/.test(text.slice(i, prefixEnd))) {
        for (const { expr, offset } of fStringExpressions(body)) {
          const exprLine =
            startLine + (body.slice(0, offset).match(/\n/g)?.length ?? 0);
          const inner = tokenizePython(expr);
          push({ type: 'op', value: '(', line: exprLine });
          for (const l of inner.lines)
            for (const t of l.tokens) push({ ...t, line: exprLine });
          push({ type: 'op', value: ')', line: exprLine });
        }
      }
      i = closed ? j + delimiter.length : j;
      continue;
    }

    if (NAME_START.test(ch)) {
      let j = i + 1;
      while (j < text.length && NAME_CHAR.test(text[j])) j++;
      push({ type: 'name', value: text.slice(i, j), line });
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      let j = i + 1;
      while (j < text.length && /[0-9A-Za-z_.]/.test(text[j])) {
        // Exponent sign: 1e-5
        if (/[eE]/.test(text[j]) && /[+-]/.test(text[j + 1] ?? '')) j++;
        j++;
      }
      push({ type: 'number', value: text.slice(i, j), line });
      i = j;
      continue;
    }

    const op = OPS.find((o) => text.startsWith(o, i)) ?? ch;
    if (OPEN.has(op)) depth++;
    else if (CLOSE.has(op)) depth = Math.max(0, depth - 1);
    push({ type: 'op', value: op, line });
    i += op.length;
  }
  if (depth > 0) hadErrors = true;
  finish();
  return { lines, comments, hadErrors };
}

/** The expressions inside an f-string's {…} (not {{ escapes or format specs). */
function fStringExpressions(body: string): { expr: string; offset: number }[] {
  const out: { expr: string; offset: number }[] = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '{') continue;
    if (body[i + 1] === '{') {
      i++;
      continue;
    }
    let depth = 0;
    let quote: string | null = null;
    let end = -1;
    let cut = -1;
    for (let j = i + 1; j < body.length; j++) {
      const c = body[j];
      if (quote) {
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if ('([{'.includes(c)) depth++;
      else if (')]'.includes(c)) depth--;
      else if (c === '}') {
        if (depth === 0) {
          end = j;
          break;
        }
        depth--;
      } else if (depth === 0 && cut === -1) {
        // Format spec (`:.2f`) or conversion (`!r`) ends the expression.
        if (c === ':' && body[j + 1] !== '=') cut = j;
        if (c === '!' && body[j + 1] !== '=') cut = j;
      }
    }
    if (end === -1) break;
    out.push({ expr: body.slice(i + 1, cut === -1 ? end : cut), offset: i });
    i = end;
  }
  return out;
}
