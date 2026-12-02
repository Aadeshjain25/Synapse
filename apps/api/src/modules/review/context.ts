import type { DiffFile } from '../mcp/diff';
import { isTestPath } from '../scans/pipeline/cleanup/paths';
import { parseFile } from '../scans/pipeline/graph/parse-file';
import { languageOf, PARSED_LANGUAGES } from '../scans/pipeline/languages';
import {
  functionAt,
  functionsOf,
  numbered,
  type FunctionSpan,
} from './functions';
import type { ReviewSource, SearchHit } from './source';

/** ~4 characters per token for code. */
export const CHARS_PER_TOKEN = 4;
export const tokensOf = (text: string) =>
  Math.ceil(text.length / CHARS_PER_TOKEN);

export interface ChangedFunction {
  name: string;
  qualifiedName: string;
  /** New body (null: removed). */
  newSpan: FunctionSpan | null;
  oldSpan: FunctionSpan | null;
  changedLines: number;
}

/** Everything known about one changed file, built once and shared by every pass. */
export interface FileReviewInput {
  path: string;
  diff: DiffFile;
  oldText: string | null;
  newText: string | null;
  newLines: string[];
  oldLines: string[];
  functions: ChangedFunction[];
  /** The diff rendered with new-side line numbers (always present). */
  diffView: string;
  /** Context sections for the prompt (empty when REVIEW_CONTEXT is off). */
  context: string;
  contextTokens: number;
  /** Set by the past-fix pass: "this file needed N fixes recently". */
  notes: string[];
}

export const isTestFile = (path: string) =>
  isTestPath(path) ||
  /(_test\.go|Tests?\.(java|kt|cs|scala)|_spec\.rb|_test\.rb|\.test\.\w+)$/.test(
    path,
  ) ||
  /(^|\/)(spec|src\/test)\//.test(path);

/** A hunk with new-side numbers on + and context lines; removed lines unnumbered. */
export function renderDiff(patch: string): string {
  const out: string[] = [];
  let newLine = 0;
  for (const line of patch.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (h) {
      newLine = Number(h[1]);
      out.push(`@@ ${h[2].trim()}`.trimEnd());
      continue;
    }
    if (line.startsWith('+'))
      out.push(`${String(newLine++).padStart(5)} + ${line.slice(1)}`);
    else if (line.startsWith('-')) out.push(`      - ${line.slice(1)}`);
    else out.push(`${String(newLine++).padStart(5)}   ${line.slice(1)}`);
  }
  return out.join('\n');
}

/** Changed functions, most changed lines first. */
export function changedFunctions(
  diff: DiffFile,
  oldSpans: FunctionSpan[],
  newSpans: FunctionSpan[],
): ChangedFunction[] {
  const byName = new Map<string, ChangedFunction>();
  const touch = (span: FunctionSpan, side: 'old' | 'new') => {
    const key = span.qualifiedName;
    const entry = byName.get(key) ?? {
      name: span.name,
      qualifiedName: key,
      newSpan: null,
      oldSpan: null,
      changedLines: 0,
    };
    if (side === 'new') entry.newSpan = span;
    else entry.oldSpan = span;
    entry.changedLines++;
    byName.set(key, entry);
  };
  for (const a of diff.added) {
    const s = functionAt(newSpans, a.line);
    if (s) touch(s, 'new');
  }
  for (const r of diff.removed) {
    const s = functionAt(oldSpans, r.line);
    if (s) touch(s, 'old');
  }
  // Pair each side with its counterpart by qualified name.
  for (const f of byName.values()) {
    f.newSpan ??=
      newSpans.find((s) => s.qualifiedName === f.qualifiedName) ?? null;
    f.oldSpan ??=
      oldSpans.find((s) => s.qualifiedName === f.qualifiedName) ?? null;
  }
  return [...byName.values()].sort((a, b) => b.changedLines - a.changedLines);
}

const KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'function',
  'typeof',
  'new',
  'await',
  'async',
  'super',
  'this',
  'self',
  'print',
  'len',
  'str',
  'int',
  'list',
  'dict',
  'set',
  'map',
  'filter',
  'range',
  'isinstance',
  'Array',
  'Object',
  'String',
  'Number',
  'Boolean',
  'Promise',
  'Error',
  'require',
  'import',
  'assert',
  'expect',
  'describe',
  'it',
  'test',
  'make',
  'append',
  'fmt',
  'sizeof',
  'elif',
  'not',
  'and',
  'or',
  'in',
  'is',
  'lambda',
  'yield',
  'puts',
  'raise',
  'throw',
  'with',
  'Some',
  'Ok',
  'Err',
  'get',
  'push',
  'then',
  'catch',
  'log',
  'error',
  'warn',
  'info',
  'debug',
]);

/** Names the changed lines call: `foo(`, `.bar(`. */
export function calledNames(lines: string[], self: Set<string>): string[] {
  const names = new Map<string, number>();
  for (const text of lines)
    for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
      const n = m[1];
      if (KEYWORDS.has(n) || self.has(n) || n.length < 3) continue;
      names.set(n, (names.get(n) ?? 0) + 1);
    }
  return [...names.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
}

const DEF_PATTERNS = (name: string) => [
  new RegExp(`\\b(def|func|fun|fn|function)\\s+(\\([^)]*\\)\\s*)?${name}\\b`),
  new RegExp(
    `\\b${name}\\s*(<[^>]*>)?\\s*\\([^;]*\\)\\s*(:[^=]+)?(\\{|=>|throws|$)`,
  ),
  new RegExp(`\\b(const|let|var)\\s+${name}\\s*=`),
];

const isDefinition = (text: string, name: string) => {
  const t = text.trim();
  if (
    /^(return|if|else|await|throw|\.|\w+\.)/.test(t) &&
    !/^(public|private|protected|static|export|async|def|func|fun|fn|function|override|internal)\b/.test(
      t,
    )
  )
    return false;
  return (
    DEF_PATTERNS(name).some((p) => p.test(t)) &&
    /^(export\s+)?(public|private|protected|static|final|abstract|override|internal|async|def|func|fun|fn|function|const|let|var|[\w<>[\]?,.]+\s+[\w$]+\s*\()/.test(
      t,
    )
  );
};

/** The header of a declaration starting at `line` (until `{` or `:` or 4 lines). */
function headerAt(lines: string[], line: number): string {
  const out: string[] = [];
  for (let i = line; i <= Math.min(lines.length, line + 3); i++) {
    out.push(lines[i - 1].trim());
    if (/[{:]\s*$|=>\s*\{?\s*$|\)\s*$/.test(lines[i - 1])) break;
  }
  return out
    .join(' ')
    .replace(/\{\s*$/, '')
    .trim();
}

/** Module specifier stems that point at `path` (for import-based caller checks). */
function importStems(path: string): string[] {
  const file = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
  const dir = path.slice(0, path.lastIndexOf('/'));
  const stems = [file];
  if (file === 'index' || file === '__init__')
    stems.push(dir.slice(dir.lastIndexOf('/') + 1));
  return stems;
}

export interface CallerSite {
  path: string;
  line: number;
  snippet: string;
  /** Confirmed by the parsed graph (imports the changed file) vs text match. */
  via: 'graph' | 'text';
}

/**
 * Up to `limit` call sites of `fn` outside its own body. TypeScript, JS and
 * Python: a text hit counts only if that file imports the changed module
 * (or is the same file), which the parser checks: the Synapse graph's own
 * import resolution, scoped to the candidate files. Other languages (Java,
 * Go, Ruby, …): whole-word text search, definitions skipped.
 */
export async function findCallers(
  source: ReviewSource,
  path: string,
  fn: ChangedFunction,
  limit: number,
): Promise<CallerSite[]> {
  if (!source.search || fn.name.length < 4) return [];
  const hits = await source.search(fn.name, 80);
  // A name found everywhere ("render", "save") gives no useful callers.
  if (hits.length >= 80) return [];
  const lang = languageOf(path);
  const graphLang = !!lang && PARSED_LANGUAGES.has(lang);
  const stems = importStems(path);
  const importsCache = new Map<string, boolean>();
  const result: CallerSite[] = [];
  const seenFiles = new Map<string, number>();
  const ordered = [...hits].sort(
    (a, b) => Number(isTestFile(a.path)) - Number(isTestFile(b.path)),
  );
  for (const hit of ordered) {
    if (result.length >= limit) break;
    if (
      hit.path === path &&
      fn.newSpan &&
      hit.line >= fn.newSpan.start &&
      hit.line <= fn.newSpan.end
    )
      continue;
    if (isDefinition(hit.text, fn.name)) continue;
    if (
      !new RegExp(
        `\\b${fn.name.replace(/\$/g, '\\$')}\\b\\s*[(<]|\\.${fn.name}\\b|::${fn.name}\\b|&${fn.name}\\b`,
      ).test(hit.text)
    )
      continue;
    if ((seenFiles.get(hit.path) ?? 0) >= 2) continue;
    const text = await source.readNew(hit.path);
    if (!text) continue;
    let via: CallerSite['via'] = 'text';
    if (
      graphLang &&
      hit.path !== path &&
      languageOf(hit.path) &&
      PARSED_LANGUAGES.has(languageOf(hit.path)!)
    ) {
      let ok = importsCache.get(hit.path);
      if (ok === undefined) {
        try {
          ok = parseFile(hit.path, text).imports.some((imp) =>
            stems.some((s) =>
              new RegExp(
                `(^|[/.])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
              ).test(imp.specifier.replace(/\.(t|j)sx?$/, '')),
            ),
          );
        } catch {
          ok = false;
        }
        importsCache.set(hit.path, ok);
      }
      if (!ok) continue;
      via = 'graph';
    } else if (graphLang) via = 'graph';
    const lines = text.split('\n');
    result.push({
      path: hit.path,
      line: hit.line,
      snippet: numbered(lines, hit.line - 5, hit.line + 5),
      via,
    });
    seenFiles.set(hit.path, (seenFiles.get(hit.path) ?? 0) + 1);
  }
  return result;
}

/** Signature of a called function: same file first, then a repo search. */
const BUILTIN_TYPES = new Set([
  'String',
  'Number',
  'Boolean',
  'Object',
  'Array',
  'Promise',
  'Map',
  'Set',
  'Date',
  'Error',
  'JSON',
  'Math',
  'Record',
  'Partial',
  'Pick',
  'Omit',
  'Readonly',
  'List',
  'Dict',
  'Optional',
  'Any',
  'Union',
  'Tuple',
  'None',
  'True',
  'False',
  'Integer',
  'Long',
  'Double',
  'Float',
  'Void',
  'Override',
  'Test',
  'TODO',
  'ID',
  'URL',
  'HTTP',
  'API',
  'JSX',
  'React',
  'Exception',
  'RuntimeException',
  'IllegalArgumentException',
  'IllegalStateException',
  'Collections',
  'Arrays',
  'Objects',
  'Collectors',
  'Stream',
  'Optional',
  'StringBuilder',
  'Logger',
  'Self',
  'Type',
  'Callable',
  'Iterable',
]);

/**
 * Class/interface/struct names the changed lines extend, implement,
 * construct or annotate with: `class X(Base)`, `extends Base`, `new Foo(`,
 * `: Foo`, `Foo[T]`. Their members are what a broken contract breaks.
 */
export function referencedTypes(lines: string[], local: Set<string>): string[] {
  const counts = new Map<string, number>();
  const bump = (n: string, w: number) => {
    if (
      n.length < 4 ||
      BUILTIN_TYPES.has(n) ||
      local.has(n) ||
      /^[A-Z0-9_]+$/.test(n)
    )
      return;
    counts.set(n, (counts.get(n) ?? 0) + w);
  };
  // Types declared in these lines are the code itself, not what it uses.
  const declared = new Set(
    lines.flatMap((t) =>
      [
        ...t.matchAll(
          /\b(?:class|interface|struct|enum|record|trait|type)\s+([A-Z]\w*)/g,
        ),
      ].map((m) => m[1]),
    ),
  );
  const inner = bump;
  const bumpUsed = (n: string, w: number) => {
    if (!declared.has(n)) inner(n, w);
  };
  for (const text of lines) {
    if (/^\s*(\/\/|#|\*|import\b|from\b|package\b|require\b)/.test(text))
      continue;
    // Generic arguments: Optional[Detector], List<Order>, Map<K, Item>.
    for (const m of text.matchAll(/[[<,]\s*([A-Z][a-z]\w*)/g))
      bumpUsed(m[1], 1);
    // Inheritance weighs most: missing abstract members, changed contracts.
    for (const m of text.matchAll(
      /\b(?:extends|implements)\s+([A-Z]\w*)|class\s+\w+\s*\(\s*([A-Z]\w*)|class\s+\w+(?:<[^>]*>)?\s*:\s*([A-Z]\w*)|<\s*([A-Z]\w*)\s*>/g,
    ))
      bumpUsed(m[1] ?? m[2] ?? m[3] ?? m[4], 3);
    for (const m of text.matchAll(
      /\bnew\s+([A-Z]\w*)|[:]\s*([A-Z]\w*)\b|\b([A-Z][a-z]\w*)\s*[[.(]/g,
    ))
      bumpUsed(m[1] ?? m[2] ?? m[3], 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
}

const TYPE_DECL = (name: string) =>
  new RegExp(
    `\\b(class|interface|trait|struct|enum|record|protocol|type)\\s+${name}\\b(?!\\s*=\\s*[^{(]*;)|\\btype\\s+${name}\\s+(struct|interface)\\b`,
  );

/** "path:line  class X(Base):" plus up to 20 member headers (abstract ones marked by the code). */
async function typeOutline(
  source: ReviewSource,
  name: string,
  /** The file under review: its own types are already in the prompt. */
  self: string,
): Promise<string | null> {
  if (!source.search) return null;
  const hits = await source.search(name, 60);
  const def = hits.find(
    (h) => !isTestFile(h.path) && TYPE_DECL(name).test(h.text),
  );
  if (!def || def.path === self) return null;
  const text = await source.readNew(def.path);
  if (!text) return null;
  const lines = text.split('\n');
  const spans = functionsOf(def.path, text);
  // The type's extent: braces, or indentation for Python/Ruby.
  const start = def.line;
  const indent = /^\s*/.exec(lines[start - 1])![0].length;
  let end = Math.min(lines.length, start + 400);
  if (/\{\s*$/.test(lines[start - 1]) || /\{/.test(lines[start - 1] ?? '')) {
    let depth = 0;
    for (let i = start - 1; i < lines.length; i++) {
      for (const ch of lines[i]) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      if (depth <= 0 && i > start - 1) {
        end = i + 1;
        break;
      }
    }
  } else {
    for (let i = start; i < lines.length; i++) {
      if (
        lines[i].trim() &&
        /^\s*/.exec(lines[i])![0].length <= indent &&
        !/^\s*(@|#|\)|end\b)/.test(lines[i])
      ) {
        end = i;
        break;
      }
    }
  }
  const members = spans
    .filter((s) => s.start > start && s.start <= end)
    .slice(0, 20)
    .map((s) => {
      // Decorators/annotations just above (e.g. @abstractmethod, @Override) matter.
      const deco = lines
        .slice(Math.max(start, s.start - 3), s.start - 1)
        .filter((l) => /^\s*@/.test(l))
        .map((l) => l.trim());
      return `${String(s.start).padStart(5)}  ${[...deco, headerAt(lines, s.start)].join(' ')}`.slice(
        0,
        220,
      );
    });
  return `${def.path}:${def.line}  ${headerAt(lines, def.line).slice(0, 200)}\n${members.join('\n')}`;
}

async function signatureOf(
  source: ReviewSource,
  name: string,
  path: string,
  newLines: string[],
  spans: FunctionSpan[],
): Promise<string | null> {
  const local = spans.find((s) => s.name === name);
  if (local)
    return `${path}:${local.start}  ${headerAt(newLines, local.start)}`;
  if (!source.search) return null;
  const hits: SearchHit[] = await source.search(name, 40);
  const def = hits.find(
    (h) => !isTestFile(h.path) && isDefinition(h.text, name),
  );
  if (!def) return null;
  const text = await source.readNew(def.path);
  const header = text ? headerAt(text.split('\n'), def.line) : def.text.trim();
  return `${def.path}:${def.line}  ${header.slice(0, 300)}`;
}

const TEST_NAME =
  /(?:\b(?:it|test|describe|context)\s*\(\s*['"`]([^'"`]{3,120})|def\s+(test_\w+)|func\s+(Test\w+)|void\s+(test\w*|\w+Test)\s*\(|@Test[\s\S]{0,80}?\s(\w+)\s*\(|\bit\s+['"]([^'"]{3,120}))/g;

/** Test names from test files about this file or its functions. */
async function relatedTests(
  source: ReviewSource,
  path: string,
  fnNames: string[],
): Promise<string[]> {
  if (!source.listFiles) return [];
  const stem = path
    .slice(path.lastIndexOf('/') + 1)
    .replace(/\.[^.]+$/, '')
    .toLowerCase();
  const files = (await source.listFiles()).filter(
    (p) =>
      isTestFile(p) &&
      p
        .slice(p.lastIndexOf('/') + 1)
        .toLowerCase()
        .replace(/[._-]?(test|tests|spec)?\.[^.]+$/, '')
        .replace(/^test_/, '')
        .includes(stem),
  );
  const names: string[] = [];
  for (const file of files.slice(0, 3)) {
    const text = await source.readNew(file);
    if (!text) continue;
    for (const m of text.matchAll(TEST_NAME)) {
      const name = m.slice(1).find(Boolean);
      if (!name) continue;
      const relevant =
        !fnNames.length ||
        fnNames.some((f) => name.toLowerCase().includes(f.toLowerCase())) ||
        names.length < 6;
      if (relevant) names.push(`${file}: ${name}`);
      if (names.length >= 15) break;
    }
  }
  return names;
}

export interface ContextOptions {
  enabled: boolean;
  tokenBudget: number;
  /** Changed functions given full bodies. */
  maxFunctions?: number;
  maxCallers?: number;
}

/** Diff ±25 lines of the new file (REVIEW_CONTEXT off, like v1). */
function surrounding(diff: DiffFile, newLines: string[]): string {
  if (!newLines.length) return '';
  const ranges: [number, number][] = [];
  for (const m of diff.patch.matchAll(
    /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm,
  )) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    const r: [number, number] = [Math.max(1, start - 25), start + count + 25];
    const last = ranges[ranges.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else ranges.push(r);
  }
  return ranges.map(([a, b]) => numbered(newLines, a, b)).join('\n...\n');
}

export async function buildFileInput(
  source: ReviewSource,
  diff: DiffFile,
  opts: ContextOptions,
): Promise<FileReviewInput> {
  const path = diff.newPath ?? diff.oldPath ?? '';
  const [oldText, newText] = await Promise.all([
    diff.oldPath ? source.readOld(diff.oldPath).catch(() => null) : null,
    diff.newPath ? source.readNew(diff.newPath).catch(() => null) : null,
  ]);
  const oldLines = oldText?.split('\n') ?? [];
  const newLines = newText?.split('\n') ?? [];
  const oldSpans = oldText ? functionsOf(diff.oldPath ?? path, oldText) : [];
  const newSpans = newText ? functionsOf(path, newText) : [];
  const functions = changedFunctions(diff, oldSpans, newSpans);
  const input: FileReviewInput = {
    path,
    diff,
    oldText,
    newText,
    oldLines,
    newLines,
    functions,
    diffView: renderDiff(diff.patch),
    context: '',
    contextTokens: 0,
    notes: [],
  };
  if (!opts.enabled) {
    input.context = surrounding(diff, newLines);
    input.contextTokens = tokensOf(input.context);
    return input;
  }

  const budget = opts.tokenBudget * CHARS_PER_TOKEN;
  const sections: string[] = [];
  let used = input.diffView.length;
  const add = (title: string, body: string) => {
    if (!body.trim()) return;
    const room = budget - used;
    if (room < 400) return;
    const text =
      body.length > room ? body.slice(0, room) + '\n… (cut to fit)' : body;
    sections.push(`### ${title}\n${text}`);
    used += text.length + title.length;
  };

  const fns = functions.slice(0, opts.maxFunctions ?? 6);
  const added = new Set(diff.added.map((a) => a.line));
  for (const f of fns) {
    if (f.newSpan) {
      const body = numbered(newLines, f.newSpan.start, f.newSpan.end)
        .split('\n')
        .map((l) =>
          added.has(Number(l.slice(0, 5))) ? l.replace(/^(\s*\d+) /, '$1+') : l,
        )
        .join('\n');
      add(
        `New ${f.qualifiedName} (${path}:${f.newSpan.start}-${f.newSpan.end}, + = changed)`,
        body,
      );
    }
    if (f.oldSpan && oldLines.length) {
      const oldBody = oldLines
        .slice(f.oldSpan.start - 1, f.oldSpan.end)
        .join('\n');
      const newBody = f.newSpan
        ? newLines.slice(f.newSpan.start - 1, f.newSpan.end).join('\n')
        : '';
      if (oldBody !== newBody)
        add(
          `Old ${f.qualifiedName} (before this PR${f.newSpan ? '' : '; REMOVED'})`,
          oldBody,
        );
    }
  }

  // Callers (graph-confirmed or text), for the changed functions.
  const callerParts: string[] = [];
  let callersLeft = opts.maxCallers ?? 5;
  for (const f of fns.slice(0, 4)) {
    if (callersLeft <= 0) break;
    const sites = await findCallers(source, path, f, callersLeft).catch(
      () => [],
    );
    callersLeft -= sites.length;
    for (const s of sites)
      callerParts.push(
        `${f.qualifiedName} is used at ${s.path}:${s.line} (${s.via}):\n${s.snippet}`,
      );
  }
  add('Callers of the changed functions', callerParts.join('\n\n'));

  // Signatures of what the changed lines call.
  const self = new Set(fns.map((f) => f.name));
  const called = calledNames(
    diff.added.map((a) => a.text),
    self,
  ).slice(0, 8);
  const sigs: string[] = [];
  for (const name of called) {
    const sig = await signatureOf(source, name, path, newLines, newSpans).catch(
      () => null,
    );
    if (sig) sigs.push(sig);
  }
  add('Signatures of functions the changed code calls', sigs.join('\n'));

  const typeNames = referencedTypes(
    diff.added.map((a) => a.text),
    new Set(newSpans.map((s) => s.name)),
  ).slice(0, 4);
  const types: string[] = [];
  for (const name of typeNames) {
    const outline = await typeOutline(source, name, path).catch(() => null);
    if (outline) types.push(outline);
  }
  add(
    'Types the changed code uses (declaration and members)',
    types.join('\n\n'),
  );

  const tests = await relatedTests(
    source,
    path,
    fns.map((f) => f.name),
  ).catch(() => []);
  add('Related tests', tests.join('\n'));

  if (!fns.length && newLines.length)
    add('Code around the change', surrounding(diff, newLines));

  input.context = sections.join('\n\n');
  input.contextTokens = tokensOf(input.context) + tokensOf(input.diffView);
  return input;
}
