import { languageOf, PARSED_LANGUAGES } from '../scans/pipeline/languages';
import { parseFile } from '../scans/pipeline/graph/parse-file';

/** A function or method in one version of a file (1-based, inclusive). */
export interface FunctionSpan {
  name: string;
  /** "Class.method" when known. */
  qualifiedName: string;
  start: number;
  end: number;
}

const CONTROL = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'new',
  'else',
  'do',
  'try',
  'synchronized',
  'using',
  'lock',
  'foreach',
  'when',
  'match',
  'throw',
  'sizeof',
  'typeof',
  'await',
  'select',
  'defer',
  'go',
  'case',
  'elif',
]);

/**
 * Functions in a file. TypeScript, JavaScript, Python, Vue and Svelte use
 * the graph's parser; every other language a header + brace (or `def … end`,
 * or indentation) heuristic, which is enough to find "the function this
 * changed line is in". Never throws.
 */
export function functionsOf(path: string, content: string): FunctionSpan[] {
  const lang = languageOf(path);
  try {
    if (lang && PARSED_LANGUAGES.has(lang)) {
      const spans = parseFile(path, content)
        .symbols.filter(
          (s) =>
            s.kind === 'FUNCTION' ||
            s.kind === 'METHOD' ||
            (s.kind === 'VARIABLE' && s.endLine > s.startLine),
        )
        .map((s) => ({
          name: s.name,
          qualifiedName: s.qualifiedName,
          start: s.startLine,
          end: s.endLine,
        }));
      if (spans.length) return spans;
    }
    if (lang === 'ruby') return rubyFunctions(content);
    if (lang === 'python')
      return indentFunctions(content, /^(\s*)(?:async\s+)?def\s+(\w+)/);
    return braceFunctions(content, lang ?? '');
  } catch {
    return [];
  }
}

/** The innermost function containing `line`. */
export function functionAt(
  spans: FunctionSpan[],
  line: number,
): FunctionSpan | null {
  let best: FunctionSpan | null = null;
  for (const s of spans)
    if (
      s.start <= line &&
      line <= s.end &&
      (!best || s.end - s.start < best.end - best.start)
    )
      best = s;
  return best;
}

const GO_FUNC = /^\s*func\s+(?:\(\s*\w*\s*\*?\s*(\w+)[^)]*\)\s*)?(\w+)\s*[[(]/;
const GENERIC_HEADER =
  /^\s*(?:[\w@<>[\],.?*&:\s]+\s+)?(?:fun\s+|fn\s+|function\s+|def\s+)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/;

function braceFunctions(content: string, lang: string): FunctionSpan[] {
  const lines = content.split('\n');
  const spans: FunctionSpan[] = [];
  // Classes with their line ranges, so a method after an inner class ends
  // gets the outer class's name.
  const classes: { name: string; start: number; end: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    const cls =
      /\b(?:class|interface|struct|enum|object|record|trait|impl)\s+([A-Za-z_]\w*)/.exec(
        text,
      );
    if (cls && !/^\s*(\/\/|\*|#)/.test(text)) {
      const end = matchBrace(lines, i);
      if (end !== null) classes.push({ name: cls[1], start: i, end });
    }
    let className = '';
    let size = Infinity;
    for (const c of classes)
      if (c.start <= i && i <= c.end && c.end - c.start < size) {
        className = c.name;
        size = c.end - c.start;
      }
    let name: string | null = null;
    let qualified: string | null = null;
    if (lang === 'go') {
      const m = GO_FUNC.exec(text);
      if (m) {
        name = m[2];
        qualified = m[1] ? `${m[1]}.${m[2]}` : m[2];
      }
    } else {
      if (/^\s*(\/\/|\*|\/\*|#|@)/.test(text) || /;\s*$/.test(text)) continue;
      const m = GENERIC_HEADER.exec(text);
      if (
        m &&
        !CONTROL.has(m[1]) &&
        !/=\s*$/.test(text.split('(')[0]) &&
        !/^\s*(return|throw|new|else|await)\b/.test(text) &&
        !/[=!<>+\-*/]=?\s*[\w$.]*\s*\($/.test(text.split('(')[0] + '(')
      ) {
        // A declaration has a type/modifier/keyword before the name, or is a
        // bare method header followed by `{`.
        const before = text.slice(0, text.indexOf(m[1])).trim();
        if (
          before ||
          /\)\s*(?:[\w<>[\],.?\s:]*)\{\s*$/.test(text) ||
          lang === 'javascript'
        ) {
          name = m[1];
          qualified = className ? `${className}.${m[1]}` : m[1];
        }
      }
    }
    if (!name) continue;
    const end = matchBrace(lines, i);
    if (end === null) continue;
    spans.push({
      name,
      qualifiedName: qualified ?? name,
      start: i + 1,
      end: end + 1,
    });
  }
  return spans;
}

/** Line index of the brace closing the first `{` at or after `from` (within 8 lines). */
function matchBrace(lines: string[], from: number): number | null {
  let depth = 0;
  let opened = false;
  for (let i = from; i < lines.length; i++) {
    if (!opened && i - from > 8) return null;
    const text = lines[i].replace(
      /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|\/\/.*$/g,
      '',
    );
    for (const ch of text) {
      if (ch === '{') {
        depth++;
        opened = true;
      } else if (ch === '}') {
        depth--;
        if (opened && depth === 0) return i;
      } else if (ch === ';' && !opened && depth === 0) {
        return null; // abstract / interface method, no body
      }
    }
  }
  return null;
}

function rubyFunctions(content: string): FunctionSpan[] {
  const lines = content.split('\n');
  const spans: FunctionSpan[] = [];
  let className = '';
  for (let i = 0; i < lines.length; i++) {
    const cls = /^\s*(?:class|module)\s+([\w:]+)/.exec(lines[i]);
    if (cls) className = cls[1];
    const m = /^(\s*)def\s+(?:self\.)?([\w?!=]+|\[\]=?)/.exec(lines[i]);
    if (!m) continue;
    // One-liner: def x = expr, or def x; ...; end
    if (
      /\bend\s*$/.test(lines[i]) ||
      /\)\s*=\s*\S/.test(lines[i]) ||
      /^\s*def\s+[\w?!]+\s*=\s*\S/.test(lines[i])
    ) {
      spans.push({
        name: m[2],
        qualifiedName: className ? `${className}#${m[2]}` : m[2],
        start: i + 1,
        end: i + 1,
      });
      continue;
    }
    const indent = m[1].length;
    let end = i;
    for (let j = i + 1; j < lines.length; j++) {
      const e = /^(\s*)end\b/.exec(lines[j]);
      if (e && e[1].length === indent) {
        end = j;
        break;
      }
      if (j === lines.length - 1) end = j;
    }
    spans.push({
      name: m[2],
      qualifiedName: className ? `${className}#${m[2]}` : m[2],
      start: i + 1,
      end: end + 1,
    });
  }
  return spans;
}

function indentFunctions(content: string, header: RegExp): FunctionSpan[] {
  const lines = content.split('\n');
  const spans: FunctionSpan[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = header.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    let end = i;
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) continue;
      const ind = /^\s*/.exec(lines[j])![0].length;
      if (ind <= indent) break;
      end = j;
    }
    spans.push({ name: m[2], qualifiedName: m[2], start: i + 1, end: end + 1 });
  }
  return spans;
}

/** Lines `start..end` (1-based) with numbers, for prompts. */
export function numbered(lines: string[], start: number, end: number): string {
  const out: string[] = [];
  for (let i = Math.max(1, start); i <= Math.min(lines.length, end); i++)
    out.push(`${String(i).padStart(5)}  ${lines[i - 1]}`);
  return out.join('\n');
}
