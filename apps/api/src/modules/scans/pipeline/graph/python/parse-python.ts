import { CodeSymbolKind, SymbolEdgeKind } from '@prisma/client';

import { fingerprintTokens } from '../fingerprint';
import type {
  FileAnalysis,
  ParsedReference,
  ParsedSymbol,
  ReferenceTarget,
} from '../types';
import { wordsOf } from '../words';
import { tokenizePython, type PyLine, type PyToken } from './tokenize';

const KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
  'match',
  'case',
]);

/** Built-ins never resolve to repository code; skipping them keeps references small. */
const BUILTINS = new Set([
  'self',
  'cls',
  'print',
  'len',
  'range',
  'str',
  'int',
  'float',
  'bool',
  'list',
  'dict',
  'set',
  'tuple',
  'type',
  'object',
  'isinstance',
  'issubclass',
  'super',
  'enumerate',
  'zip',
  'map',
  'filter',
  'sorted',
  'reversed',
  'min',
  'max',
  'sum',
  'any',
  'all',
  'abs',
  'round',
  'open',
  'getattr',
  'setattr',
  'hasattr',
  'delattr',
  'iter',
  'next',
  'repr',
  'hash',
  'id',
  'vars',
  'dir',
  'format',
  'input',
  'bytes',
  'bytearray',
  'frozenset',
  'property',
  'staticmethod',
  'classmethod',
  'Exception',
  'ValueError',
  'TypeError',
  'KeyError',
  'IndexError',
  'RuntimeError',
  'NotImplementedError',
  'AttributeError',
  'StopIteration',
  '__name__',
  '__file__',
]);

/** Calls that reach a network or database (N+1 inside a loop). */
const HTTP_ROOTS = new Set(['requests', 'httpx', 'aiohttp', 'urllib3']);
const HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'request',
  'urlopen',
]);
const DB_ROOTS = new Set([
  'db',
  'session',
  'cursor',
  'conn',
  'connection',
  'collection',
  'engine',
  'client',
]);
const DB_METHODS = new Set([
  'query',
  'execute',
  'executemany',
  'scalar',
  'scalars',
  'get',
  'find',
  'find_one',
  'insert_one',
  'update_one',
  'delete_one',
  'fetch',
  'fetchrow',
  'fetchval',
]);
const ORM_METHODS = new Set([
  'get',
  'filter',
  'exclude',
  'create',
  'update',
  'delete',
  'count',
  'first',
  'last',
  'exists',
  'get_or_create',
  'update_or_create',
]);

interface Block {
  indent: number;
  kind: 'def' | 'class' | 'loop' | 'other';
  /** Symbol for top-level functions, methods and top-level classes. */
  symbol?: number;
  className?: string;
  /** Parameter name → annotated class, for `repo.get()` → Repo.get. */
  typed?: Map<string, string>;
  lastLine: number;
  /** Logical lines of a function body, for its fingerprint. */
  body?: PyLine[];
  /** Whether a line of the body has been seen (for the docstring). */
  started?: boolean;
}

const isOp = (t: PyToken | undefined, value: string) =>
  !!t && t.type === 'op' && t.value === value;
const isName = (t: PyToken | undefined): t is PyToken =>
  !!t && t.type === 'name';

/**
 * Parses one Python file into the same shape as TypeScript files: top-level
 * functions, classes and their methods, module-level variables, imports
 * (absolute and relative) and the calls each function makes. Syntax only,
 * like the TypeScript parser: names are resolved across files later.
 */
export function parsePython(path: string, content: string): FileAnalysis {
  const { lines, comments, hadErrors } = tokenizePython(content);
  const analysis: FileAnalysis = {
    symbols: [],
    imports: [],
    reExports: [],
    exportAliases: new Map(),
    references: [],
    fieldTypes: new Map(),
    apiCalls: [],
    hadErrors,
  };
  const isPackageInit = /(^|\/)__init__\.pyi?$/.test(path);
  const stack: Block[] = [];
  const docstrings = new Map<number, string>();
  let pendingDecorators: { names: string[]; tokens: PyToken[]; start: number } =
    { names: [], tokens: [], start: 0 };
  let declaredAll: Set<string> | null = null;
  const seenRefs = new Set<string>();

  const close = (block: Block) => {
    if (block.symbol === undefined) return;
    const symbol = analysis.symbols[block.symbol];
    symbol.endLine = Math.max(symbol.endLine, block.lastLine);
    if (block.kind === 'def' && block.body?.length) {
      const print = fingerprintTokens(
        normalise(block.body),
        normalise(block.body, symbol.name),
      );
      symbol.fingerprint = print.hash;
      symbol.exactHash = print.exactHash;
      symbol.tokenCount = print.tokenCount;
      symbol.shingles = print.shingles;
    }
  };

  const nearest = (kind: 'def' | 'class') =>
    [...stack].reverse().find((b) => b.kind === kind);
  const owner = () =>
    [...stack].reverse().find((b) => b.kind === 'def' || b.kind === 'class');

  const addSymbol = (
    name: string,
    kind: CodeSymbolKind,
    start: number,
    end: number,
    extra: { className?: string; decorators?: string[] } = {},
  ): number => {
    const isPrivate = name.startsWith('_') && !/^__\w+__$/.test(name);
    const symbol: ParsedSymbol = {
      name,
      qualifiedName: extra.className ? `${extra.className}.${name}` : name,
      kind,
      startLine: start,
      endLine: end,
      // Python has no `export`: module-level names without a leading
      // underscore are public (narrowed by __all__ at the end).
      exported: !extra.className && !name.startsWith('_'),
      isDefault: false,
      className: extra.className,
      decorators: extra.decorators ?? [],
      isPrivate,
    };
    analysis.symbols.push(symbol);
    return analysis.symbols.length - 1;
  };

  const reference = (
    from: number | null,
    target: ReferenceTarget,
    kind: SymbolEdgeKind,
    line: number,
  ) => {
    const key = `${from}|${JSON.stringify(target)}|${kind}`;
    if (seenRefs.has(key)) return;
    seenRefs.add(key);
    const ref: ParsedReference = { from, target, kind, line };
    analysis.references.push(ref);
  };

  /** Calls and name uses in `tokens`, made by symbol `from`. */
  const scan = (
    tokens: PyToken[],
    from: number | null,
    typed: Map<string, string> | undefined,
    loop: boolean,
  ) => {
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (!isName(t) || isOp(tokens[i - 1], '.')) continue;
      if (KEYWORDS.has(t.value)) continue;
      // Keyword argument or assignment target: `f(x=1)`, `x = …` (but not
      // the type in `x: Hazard = …`).
      if (isOp(tokens[i + 1], '=') && !isOp(tokens[i - 1], ':')) continue;

      // Dotted chain: a.b.c(…)
      const chain = [t.value];
      let j = i;
      while (isOp(tokens[j + 1], '.') && isName(tokens[j + 2])) {
        chain.push(tokens[j + 2].value);
        j += 2;
      }
      // Assigning to an attribute isn't a use: `self.total = 0`.
      if (chain.length > 1 && isOp(tokens[j + 1], '=')) {
        i = j;
        continue;
      }
      const called = isOp(tokens[j + 1], '(');
      const kind = called ? SymbolEdgeKind.CALLS : SymbolEdgeKind.REFERENCES;

      if (from !== null && loop && called && isApiCall(chain)) {
        analysis.apiCalls.push({
          symbol: from,
          kind: 'loop',
          callee: chain.filter((p) => p !== 'self').join('.'),
          line: t.line,
        });
      }

      if ((t.value === 'self' || t.value === 'cls') && chain.length >= 2) {
        if (chain.length === 2) {
          reference(from, { type: 'this', member: chain[1] }, kind, t.line);
        } else {
          reference(
            from,
            { type: 'field', field: chain[1], member: chain[2] },
            kind,
            t.line,
          );
        }
      } else if (chain.length >= 2) {
        // Using `pattern.sub()` or `log.info()` uses `pattern` / `log` too.
        if (!BUILTINS.has(t.value))
          reference(
            from,
            { type: 'name', name: t.value },
            SymbolEdgeKind.REFERENCES,
            t.line,
          );
        const typeName = typed?.get(t.value);
        reference(
          from,
          typeName
            ? { type: 'typed', typeName, member: chain[1] }
            : { type: 'member', object: t.value, member: chain[1] },
          kind,
          t.line,
        );
      } else if (!BUILTINS.has(t.value)) {
        reference(from, { type: 'name', name: t.value }, kind, t.line);
      }
      i = j;
    }
  };

  const fieldTypes = (className: string) => {
    let map = analysis.fieldTypes.get(className);
    if (!map)
      analysis.fieldTypes.set(className, (map = new Map<string, string>()));
    return map;
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    while (stack.length && stack[stack.length - 1].indent >= line.indent) {
      close(stack.pop() as Block);
    }
    for (const block of stack) {
      block.lastLine = line.end;
      if (block.kind === 'def') block.body?.push(line);
    }

    const tokens = line.tokens;
    const first = tokens[0];
    const opensBlock = isOp(tokens[tokens.length - 1], ':');
    const def = nearest('def');
    const cls = nearest('class');
    const inLoop = stack.some((b) => b.kind === 'loop');
    const from = owner()?.symbol ?? null;

    // Docstring: the first statement of a def or class body.
    const parent = stack[stack.length - 1];
    if (parent && !parent.started) {
      parent.started = true;
      if (
        parent.symbol !== undefined &&
        tokens.length === 1 &&
        first.type === 'string'
      ) {
        docstrings.set(parent.symbol, first.value);
      }
    }

    // Decorators wait for the def/class that follows.
    if (isOp(first, '@')) {
      if (!pendingDecorators.tokens.length)
        pendingDecorators.start = line.start;
      const names = tokens.filter(isName).map((t) => t.value);
      const callIndex = tokens.findIndex((t) => isOp(t, '('));
      const head = (callIndex === -1 ? tokens : tokens.slice(0, callIndex))
        .filter(isName)
        .map((t) => t.value);
      pendingDecorators.names.push(head[head.length - 1] ?? names[0] ?? '?');
      pendingDecorators.tokens.push(...tokens.slice(1));
      continue;
    }

    const defAt =
      first?.value === 'def'
        ? 0
        : first?.value === 'async' && tokens[1]?.value === 'def'
          ? 1
          : -1;
    if (defAt >= 0 && isName(tokens[defAt + 1])) {
      const name = tokens[defAt + 1].value;
      const start = pendingDecorators.tokens.length
        ? pendingDecorators.start
        : line.start;
      const decorators = pendingDecorators.names;
      const decoratorTokens = pendingDecorators.tokens;
      pendingDecorators = { names: [], tokens: [], start: 0 };

      // Methods belong to the nearest class unless a def sits in between.
      const ownerBlock = owner();
      let symbol: number | undefined;
      let className: string | undefined;
      if (!ownerBlock) {
        symbol = addSymbol(name, CodeSymbolKind.FUNCTION, start, line.end, {
          decorators,
        });
      } else if (
        ownerBlock.kind === 'class' &&
        ownerBlock.symbol !== undefined
      ) {
        className = ownerBlock.className;
        symbol = addSymbol(name, CodeSymbolKind.METHOD, start, line.end, {
          className,
          decorators,
        });
      }

      // Parameters: `repo: UserRepository` lets `repo.get()` resolve.
      const typed = new Map(def?.typed ?? []);
      const open = tokens.findIndex((t, k) => k > defAt && isOp(t, '('));
      let depth = 0;
      let close = tokens.length - 1;
      for (let k = open; k >= 0 && k < tokens.length; k++) {
        if (isOp(tokens[k], '(') || isOp(tokens[k], '[')) depth++;
        if (isOp(tokens[k], ')') || isOp(tokens[k], ']')) depth--;
        if (depth === 0) {
          close = k;
          break;
        }
        if (
          depth === 1 &&
          isName(tokens[k]) &&
          (isOp(tokens[k - 1], '(') || isOp(tokens[k - 1], ',')) &&
          isOp(tokens[k + 1], ':')
        ) {
          const annotation = annotationName(tokens, k + 2);
          if (annotation) typed.set(tokens[k].value, annotation);
        }
      }
      const reporter = symbol ?? from;
      scan(decoratorTokens, reporter, typed, false);
      // Defaults and annotations (`db = Depends(get_db)`), not the name itself.
      const header = tokens.slice(open + 1, close).filter((_, k, arr) => {
        const prev = arr[k - 1];
        const next = arr[k + 1];
        // Drop parameter names; keep their annotations and default values.
        return !(
          isName(arr[k]) &&
          (k === 0 || isOp(prev, ',') || isOp(prev, '*') || isOp(prev, '**')) &&
          (isOp(next, ':') || isOp(next, '=') || isOp(next, ',') || !next)
        );
      });
      scan(header, reporter, typed, false);
      scan(tokens.slice(close + 1), reporter, typed, false);

      if (opensBlock) {
        stack.push({
          indent: line.indent,
          kind: 'def',
          symbol,
          className,
          typed,
          lastLine: line.end,
          body: [],
        });
      }
      continue;
    }

    if (first?.value === 'class' && isName(tokens[1])) {
      const name = tokens[1].value;
      const start = pendingDecorators.tokens.length
        ? pendingDecorators.start
        : line.start;
      const decorators = pendingDecorators.names;
      const decoratorTokens = pendingDecorators.tokens;
      pendingDecorators = { names: [], tokens: [], start: 0 };
      // Classes nested in functions or classes are implementation details.
      const symbol = owner()
        ? undefined
        : addSymbol(name, CodeSymbolKind.CLASS, start, line.end, {
            decorators,
          });
      const reporter = symbol ?? from;
      scan(decoratorTokens, reporter, undefined, false);
      // Base classes: class Admin(User, metaclass=ABCMeta)
      if (isOp(tokens[2], '(')) {
        let depth = 0;
        let part: PyToken[] = [];
        const flush = () => {
          const names = part.filter(isName);
          if (
            reporter !== null &&
            reporter !== undefined &&
            names.length &&
            !part.some((t) => isOp(t, '=')) &&
            names[0].value !== 'object'
          ) {
            const target: ReferenceTarget =
              names.length === 1
                ? { type: 'name', name: names[0].value }
                : {
                    type: 'member',
                    object: names[0].value,
                    member: names[names.length - 1].value,
                  };
            reference(reporter, target, SymbolEdgeKind.EXTENDS, line.start);
          }
          part = [];
        };
        for (let k = 2; k < tokens.length; k++) {
          const t = tokens[k];
          if (isOp(t, '(') || isOp(t, '[')) {
            depth++;
            if (depth === 1) continue;
          }
          if (isOp(t, ')') || isOp(t, ']')) {
            depth--;
            if (depth === 0) {
              flush();
              break;
            }
          }
          if (depth === 1 && isOp(t, ',')) {
            flush();
            continue;
          }
          // Generic arguments (Mixin[Flask]) aren't bases.
          if (depth === 1) part.push(t);
        }
      }
      if (opensBlock) {
        stack.push({
          indent: line.indent,
          kind: 'class',
          symbol,
          className: symbol !== undefined ? name : undefined,
          lastLine: line.end,
        });
      }
      continue;
    }
    pendingDecorators = { names: [], tokens: [], start: 0 };

    if (first?.value === 'import') {
      importStatement(tokens.slice(1), line.start, analysis);
      continue;
    }
    if (first?.value === 'from' && tokens.some((t) => t.value === 'import')) {
      fromImport(tokens, line.start, analysis, !def && !cls && isPackageInit);
      continue;
    }

    // Module-level names: CONFIG = …, router = APIRouter(), Alias: TypeAlias = …
    if (!owner() && isName(first) && !KEYWORDS.has(first.value)) {
      const assigns =
        isOp(tokens[1], '=') || (isOp(tokens[1], ':') && !opensBlock);
      if (assigns) {
        if (first.value === '__all__') {
          declaredAll = new Set(
            tokens.filter((t) => t.type === 'string').map((t) => t.value),
          );
          continue;
        }
        const symbol = addSymbol(
          first.value,
          CodeSymbolKind.VARIABLE,
          line.start,
          line.end,
        );
        // From the ':' or '=' on, so an annotation's type counts as a use.
        scan(tokens.slice(1), symbol, undefined, false);
        continue;
      }
    }

    // Field types: `self.repo = UserRepo(…)`, `self.repo: UserRepo`, or
    // `repo: UserRepo` in a class body (dataclasses, pydantic).
    if (cls?.className) {
      const fields = fieldTypes(cls.className);
      if (
        def &&
        isName(first) &&
        first.value === 'self' &&
        isOp(tokens[1], '.') &&
        isName(tokens[2])
      ) {
        if (isOp(tokens[3], ':')) {
          const type = annotationName(tokens, 4);
          if (type) fields.set(tokens[2].value, type);
        } else if (isOp(tokens[3], '=') && isName(tokens[4])) {
          const call = [tokens[4].value];
          let k = 4;
          while (isOp(tokens[k + 1], '.') && isName(tokens[k + 2])) {
            call.push(tokens[k + 2].value);
            k += 2;
          }
          const type = isOp(tokens[k + 1], '(')
            ? call[call.length - 1]
            : def.typed?.get(tokens[4].value);
          if (type && /^[A-Z]/.test(type)) fields.set(tokens[2].value, type);
        }
      } else if (!def && isName(first) && isOp(tokens[1], ':')) {
        const type = annotationName(tokens, 2);
        if (type) fields.set(first.value, type);
      }
    }

    scan(tokens, from, def?.typed, inLoop);

    if (opensBlock) {
      const keyword =
        first?.value === 'async' ? tokens[1]?.value : first?.value;
      stack.push({
        indent: line.indent,
        kind: keyword === 'for' || keyword === 'while' ? 'loop' : 'other',
        lastLine: line.end,
      });
    }
  }
  while (stack.length) close(stack.pop() as Block);

  if (declaredAll) {
    const all = declaredAll;
    for (const s of analysis.symbols) {
      if (!s.className) s.exported = all.has(s.name);
    }
  }

  // Words: leading comments, docstrings, and (for functions) comments and
  // strings in the body. A class keeps only its own: methods carry theirs.
  const strings: { line: number; text: string }[] = [];
  for (const l of lines)
    for (const t of l.tokens)
      if (t.type === 'string') strings.push({ line: t.line, text: t.value });
  analysis.symbols.forEach((s, i) => {
    let lead = s.startLine;
    while (comments.some((c) => c.line === lead - 1)) lead--;
    const texts: string[] = comments
      .filter((c) => c.line >= lead && c.line < s.startLine)
      .map((c) => c.text);
    const doc = docstrings.get(i);
    if (doc) texts.push(doc);
    if (s.kind !== CodeSymbolKind.CLASS) {
      for (const c of comments)
        if (c.line >= s.startLine && c.line <= s.endLine) texts.push(c.text);
      for (const str of strings)
        if (
          str.line >= s.startLine &&
          str.line <= s.endLine &&
          str.text !== doc
        )
          texts.push(str.text);
    }
    const words = wordsOf(texts);
    if (words) s.words = words;
  });
  return analysis;
}

/** `Optional[UserRepo]` → "UserRepo", `repo.UserRepo` → "UserRepo". */
function annotationName(tokens: PyToken[], from: number): string | null {
  let last: string | null = null;
  for (let k = from; k < tokens.length; k++) {
    const t = tokens[k];
    if (isOp(t, '=') || isOp(t, ',') || isOp(t, ')')) break;
    if (isName(t) && /^[A-Z]/.test(t.value) && !WRAPPERS.has(t.value))
      last = t.value;
  }
  return last;
}
const WRAPPERS = new Set([
  'Optional',
  'List',
  'Dict',
  'Set',
  'Tuple',
  'Union',
  'Annotated',
  'Type',
  'Sequence',
  'Iterable',
  'Mapping',
  'Callable',
  'Any',
  'None',
]);

function isApiCall(chain: string[]): boolean {
  const parts = chain[0] === 'self' ? chain.slice(1) : chain;
  if (parts.length < 2) return false;
  const method = parts[parts.length - 1];
  if (HTTP_ROOTS.has(parts[0]) && HTTP_METHODS.has(method)) return true;
  if (DB_ROOTS.has(parts[parts.length - 2]) && DB_METHODS.has(method))
    return true;
  // Django ORM: User.objects.filter(…)
  return parts[parts.length - 2] === 'objects' && ORM_METHODS.has(method);
}

/** `import a.b as c, d` */
function importStatement(
  tokens: PyToken[],
  line: number,
  analysis: FileAnalysis,
): void {
  for (const part of split(tokens)) {
    const asAt = part.findIndex((t) => t.value === 'as');
    const dotted = (asAt === -1 ? part : part.slice(0, asAt))
      .map((t) => t.value)
      .join('');
    if (!dotted) continue;
    if (asAt !== -1 && isName(part[asAt + 1])) {
      analysis.imports.push({
        specifier: dotted,
        line,
        bindings: [{ imported: '*', local: part[asAt + 1].value }],
      });
    } else {
      // `import a.b` binds `a`; the file import edge still points at a/b.
      const root = dotted.split('.')[0];
      analysis.imports.push({ specifier: dotted, line, bindings: [] });
      analysis.imports.push({
        specifier: root,
        line,
        bindings: [{ imported: '*', local: root }],
      });
    }
  }
}

/** `from .models import User as U, Post` */
function fromImport(
  tokens: PyToken[],
  line: number,
  analysis: FileAnalysis,
  reExport: boolean,
): void {
  const importAt = tokens.findIndex((t) => t.value === 'import');
  const specifier = tokens
    .slice(1, importAt)
    .map((t) => t.value)
    .join('');
  const names = tokens
    .slice(importAt + 1)
    .filter((t) => !isOp(t, '(') && !isOp(t, ')'));
  if (names.length === 1 && isOp(names[0], '*')) {
    analysis.imports.push({ specifier, line, bindings: [] });
    analysis.reExports.push({ specifier, names: null });
    return;
  }
  const bindings = split(names).flatMap((part) => {
    if (!isName(part[0])) return [];
    const local =
      part[1]?.value === 'as' && isName(part[2])
        ? part[2].value
        : part[0].value;
    return [{ imported: part[0].value, local }];
  });
  analysis.imports.push({ specifier, line, bindings, submodules: true });
  if (reExport && bindings.length) {
    analysis.reExports.push({
      specifier,
      names: bindings.map((b) => ({ imported: b.imported, exported: b.local })),
    });
  }
}

function split(tokens: PyToken[]): PyToken[][] {
  const out: PyToken[][] = [[]];
  for (const t of tokens) {
    if (isOp(t, ',')) out.push([]);
    else out[out.length - 1].push(t);
  }
  return out.filter((p) => p.length);
}

/**
 * A body as a stream of syntax: local names and literal values erased (so a
 * renamed copy still matches), attribute and callee names kept.
 */
/**
 * The body as a token stream: names of locals and literal values erased.
 * With `selfName`, the exact stream instead: literal values, attributes and
 * callees kept; plain names numbered in order of appearance (so renamed
 * variables still match) and the function's own name erased.
 */
function normalise(lines: PyLine[], selfName?: string): string[] {
  const exact = selfName !== undefined;
  const numbered = new Map<string, string>();
  const keep = (v: string) => {
    if (v === selfName) return 'self-name';
    let n = numbered.get(v);
    if (!n) numbered.set(v, (n = `v${numbered.size}`));
    return n;
  };
  const out: string[] = [];
  let base: number | null = null;
  for (const line of lines) {
    base ??= line.indent;
    out.push(`nl${Math.max(0, line.indent - base)}`);
    line.tokens.forEach((t, i) => {
      if (t.type === 'string' || t.type === 'number')
        out.push(exact ? `lit:${t.value}` : 'lit');
      else if (t.type === 'op') out.push(t.value);
      else if (KEYWORDS.has(t.value)) out.push(t.value);
      else if (isOp(line.tokens[i - 1], '.')) out.push(`.${t.value}`);
      else if (isOp(line.tokens[i + 1], '(')) out.push(`call:${t.value}`);
      else out.push(exact ? `id:${keep(t.value)}` : 'id');
    });
  }
  return out;
}
