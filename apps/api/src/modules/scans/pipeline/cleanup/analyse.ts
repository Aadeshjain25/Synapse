import {
  CodeSymbolKind,
  FindingConfidence,
  FindingType,
  SymbolEdgeKind,
} from '@prisma/client';

import type { CodeGraph, GraphSymbol } from '../graph/build-graph';
import { fnv1a } from '../graph/fingerprint';
import type { ImportResolver } from '../graph/resolve-imports';
import {
  isRouteFile,
  LIFECYCLE_METHODS,
  isConfigPath,
  isConventionalEntry,
  isFrozenCopy,
  isTestPath,
} from './paths';

export interface FindingDraft {
  type: FindingType;
  confidence: FindingConfidence;
  fileId?: string;
  symbolId?: string;
  relatedSymbolId?: string;
  similarity?: number;
  message: string;
  details: Record<string, string | number | boolean>;
}

export interface CleanupInput {
  graph: CodeGraph;
  files: { id: string; path: string }[];
  /** package.json contents by path, to find published entry points. */
  configs: Map<string, string>;
  resolver: ImportResolver;
}

/** Keep the report readable and the database small. */
const MAX_PER_TYPE = 300;
const EXACT_MIN_TOKENS = 40;
const NEAR_MIN_TOKENS = 60;
const NEAR_THRESHOLD = 0.85;

/**
 * The cleanup scan: dead code, duplicated functions and wasteful API calls,
 * computed from the deterministic graph. Every finding carries a confidence
 * and a plain-English reason; frameworks' conventions are allow-listed so we
 * don't tell people to delete their Next.js pages or NestJS controllers.
 */
export function analyseCleanup(input: CleanupInput): FindingDraft[] {
  const pathOf = new Map(input.files.map((f) => [f.id, f.path]));
  const entries = entryFiles(input);
  const dead = findDeadCode(input, pathOf, entries, libraryDirs(input.configs));
  const duplicates = findDuplicates(input.graph.symbols);
  const api = findApiCalls(input.graph);
  return [...dead, ...duplicates, ...api];
}

// ─── dead code ──────────────────────────────────────────────────────────────

function findDeadCode(
  { graph, files }: CleanupInput,
  pathOf: Map<string, string>,
  entries: Set<string>,
  libraries: string[] = [],
): FindingDraft[] {
  // Inside a published npm package, exports are API for other repos.
  const inLibrary = (path: string) =>
    libraries.some((dir) => dir === '' || path.startsWith(`${dir}/`));
  const symbolById = new Map(graph.symbols.map((s) => [s.id, s]));
  const prodUse = new Map<string, number>();
  const testUse = new Map<string, number>();
  const bump = (map: Map<string, number>, id: string) =>
    map.set(id, (map.get(id) ?? 0) + 1);

  for (const edge of graph.edges) {
    const from = symbolById.get(edge.fromSymbolId);
    if (!from) continue;
    bump(isTestPath(from.filePath) ? testUse : prodUse, edge.toSymbolId);
  }
  for (const [symbolId, fileIds] of graph.usedAtTopLevel) {
    for (const fileId of fileIds) {
      bump(isTestPath(pathOf.get(fileId) ?? '') ? testUse : prodUse, symbolId);
    }
  }

  const prodImporters = new Map<string, number>();
  const testImporters = new Map<string, number>();
  for (const imp of graph.imports) {
    const fromTest = isTestPath(pathOf.get(imp.fromFileId) ?? '');
    bump(fromTest ? testImporters : prodImporters, imp.toFileId);
  }

  const symbolsByFile = new Map<string, GraphSymbol[]>();
  for (const symbol of graph.symbols) {
    const list = symbolsByFile.get(symbol.fileId) ?? [];
    list.push(symbol);
    symbolsByFile.set(symbol.fileId, list);
  }

  // Used from another file (not just from inside its own file).
  const foreignUse = new Set<string>();
  const polymorphic = new Set<string>();
  for (const edge of graph.edges) {
    const from = symbolById.get(edge.fromSymbolId);
    const to = symbolById.get(edge.toSymbolId);
    if (from && to && from.fileId !== to.fileId) foreignUse.add(to.id);
    // Classes that extend/implement something, or are extended: their
    // methods may be called through the parent type.
    if (
      edge.kind === SymbolEdgeKind.EXTENDS ||
      edge.kind === SymbolEdgeKind.IMPLEMENTS
    ) {
      polymorphic.add(edge.fromSymbolId);
      polymorphic.add(edge.toSymbolId);
    }
  }
  // Python is duck-typed: a call to `source.fetch()` through a Protocol or
  // base type may reach any class's `fetch`, so a called method name counts
  // as used for every Python class that has it.
  const calledPythonMethods = new Set<string>();
  for (const edge of graph.edges) {
    const to = symbolById.get(edge.toSymbolId);
    if (to?.kind === CodeSymbolKind.METHOD && to.filePath.endsWith('.py'))
      calledPythonMethods.add(to.name);
  }
  const classes = new Map<string, GraphSymbol>();
  for (const symbol of graph.symbols) {
    if (symbol.kind === CodeSymbolKind.CLASS)
      classes.set(`${symbol.fileId}:${symbol.name}`, symbol);
  }

  const ignoredFile = (fileId: string) => {
    const path = pathOf.get(fileId) ?? '';
    return isTestPath(path) || isConfigPath(path);
  };

  // Symbols a package publishes through its entry files (barrels with
  // `export * from`) are public API, not dead code.
  const published = new Set<string>();
  const queue: { fileId: string; names: string[] | null }[] = [...entries].map(
    (fileId) => ({ fileId, names: null }),
  );
  const visited = new Set<string>();
  while (queue.length) {
    const { fileId, names } = queue.shift() as (typeof queue)[number];
    const key = `${fileId}:${names?.join(',') ?? '*'}`;
    if (visited.has(key)) continue;
    visited.add(key);
    for (const symbol of symbolsByFile.get(fileId) ?? []) {
      if (symbol.exported && (!names || names.includes(symbol.name))) {
        published.add(symbol.id);
      }
    }
    for (const re of graph.reExports) {
      if (re.fromFileId === fileId)
        queue.push({ fileId: re.toFileId, names: re.names });
    }
  }

  const findings: FindingDraft[] = [];
  const unimportedFiles = new Set<string>();

  // Whole files nothing imports.
  for (const file of files) {
    const symbols = symbolsByFile.get(file.id);
    if (!symbols?.length || ignoredFile(file.id)) continue;
    if (entries.has(file.id) || graph.wholeModuleUsed.has(file.id)) continue;
    if (symbols.some((s) => published.has(s.id))) continue;
    // Published packages often expose files through dist/ subpaths we can't
    // map back to source; an exporting file there is public API.
    if (inLibrary(file.path) && symbols.some((s) => s.exported)) continue;
    if ((prodImporters.get(file.id) ?? 0) > 0) continue;
    if (
      symbols.some((s) => (prodUse.get(s.id) ?? 0) > 0 && foreignUse.has(s.id))
    )
      continue;
    unimportedFiles.add(file.id);
    const tests = testImporters.get(file.id) ?? 0;
    findings.push({
      type: FindingType.DEAD_CODE,
      confidence: tests ? FindingConfidence.LOW : FindingConfidence.MEDIUM,
      fileId: file.id,
      message: tests
        ? `${file.path} is only imported by tests. Fine for test helpers; otherwise it's unused in production.`
        : `${file.path} isn't imported anywhere in this repository. If nothing loads it by name (a framework, a script, another repo), it can be deleted.`,
      details: {
        reason: tests ? 'only_imported_by_tests' : 'unimported_file',
        path: file.path,
        symbols: symbols.length,
        importedByTests: tests,
      },
    });
  }

  for (const symbol of graph.symbols) {
    if (ignoredFile(symbol.fileId) || unimportedFiles.has(symbol.fileId))
      continue;
    if (symbol.decorators.length) continue; // framework-managed (NestJS, Angular, TypeORM…)
    // Python calls __dunder__ functions itself (module __getattr__, __init__…).
    if (symbol.filePath.endsWith('.py') && /^__\w+__$/.test(symbol.name))
      continue;
    const prod = prodUse.get(symbol.id) ?? 0;
    if (prod > 0) continue;
    const tests = testUse.get(symbol.id) ?? 0;
    const isEntryFile =
      entries.has(symbol.fileId) || graph.wholeModuleUsed.has(symbol.fileId);
    const where = `${symbol.filePath}:${symbol.startLine}`;
    const base = {
      type: FindingType.DEAD_CODE,
      fileId: symbol.fileId,
      symbolId: symbol.id,
    };
    const details = (reason: string) => ({
      reason,
      path: symbol.filePath,
      line: symbol.startLine,
      usedInTests: tests,
    });

    if (symbol.kind === CodeSymbolKind.METHOD) {
      const owner = classes.get(`${symbol.fileId}:${symbol.className}`);
      // A dead class is reported once, not once per method.
      if (
        owner &&
        (prodUse.get(owner.id) ?? 0) === 0 &&
        !owner.decorators.length &&
        !((isEntryFile || inLibrary(symbol.filePath)) && owner.exported)
      )
        continue;
      if (LIFECYCLE_METHODS.has(symbol.name)) continue;
      // Python: __dunder__ methods are called by the language itself, and
      // decorated ones (@property, @app.route) by the framework.
      if (/^__\w+__$/.test(symbol.name) || symbol.decorators.length) continue;
      if (owner?.decorators.length) continue; // e.g. controller handlers called by the framework
      if (owner && polymorphic.has(owner.id)) continue;
      // Public methods of a class a library exports are called by its users.
      if (
        owner?.exported &&
        !symbol.isPrivate &&
        (published.has(owner.id) || inLibrary(symbol.filePath))
      )
        continue;
      if (
        symbol.filePath.endsWith('.py') &&
        calledPythonMethods.has(symbol.name)
      )
        continue;
      if (symbol.isPrivate) {
        findings.push({
          ...base,
          confidence: tests ? FindingConfidence.LOW : FindingConfidence.HIGH,
          message: tests
            ? `Private method ${symbol.qualifiedName} (${where}) is only used in tests.`
            : `Private method ${symbol.qualifiedName} (${where}) is never called. Safe to delete.`,
          details: details('unused_private_method'),
        });
      } else {
        findings.push({
          ...base,
          confidence: FindingConfidence.LOW,
          message: `No callers found for ${symbol.qualifiedName} (${where}). It may be called dynamically or by a framework; check before deleting.`,
          details: details('unused_public_method'),
        });
      }
      continue;
    }

    const isType =
      symbol.kind === CodeSymbolKind.INTERFACE ||
      symbol.kind === CodeSymbolKind.TYPE_ALIAS;

    if (symbol.exported) {
      if (
        isEntryFile ||
        isType ||
        published.has(symbol.id) ||
        inLibrary(symbol.filePath)
      )
        continue;
      findings.push({
        ...base,
        confidence: tests ? FindingConfidence.LOW : FindingConfidence.MEDIUM,
        message: tests
          ? `${symbol.qualifiedName} (${where}) is exported but only used in tests.`
          : `${symbol.qualifiedName} (${where}) is exported but never imported anywhere in this repository. Delete it unless another repo uses it.`,
        details: details(tests ? 'only_used_in_tests' : 'unused_export'),
      });
      continue;
    }

    if (symbol.name === 'default') continue;
    findings.push({
      ...base,
      confidence: tests
        ? FindingConfidence.LOW
        : isType
          ? FindingConfidence.MEDIUM
          : FindingConfidence.HIGH,
      message: tests
        ? `${symbol.qualifiedName} (${where}) is only used in tests.`
        : `${describeKind(symbol.kind)} ${symbol.qualifiedName} (${where}) is never used. Safe to delete.`,
      details: details(tests ? 'only_used_in_tests' : 'unused'),
    });
  }

  return cap(findings);
}

/** A source file named in an npm script command (not in dist/ or build/). */
const SCRIPT_FILE =
  /(?:^|[\s='"])((?!dist\/|build\/)[\w./-]+\.(?:[cm]?[jt]sx?|py))(?=$|[\s'"])/g;

/** Conventional entry points plus files package.json publishes (main/exports/bin) or runs (scripts). */
function entryFiles({ files, configs, resolver }: CleanupInput): Set<string> {
  const idByPath = new Map(files.map((f) => [f.path, f.id]));
  const entries = new Set<string>();
  for (const file of files)
    if (isConventionalEntry(file.path)) entries.add(file.id);

  for (const [path, text] of configs) {
    if (!path.endsWith('package.json')) continue;
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const prefix = dir ? `${dir}/` : '';
    const candidates: string[] = [];
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      collect(json.main, candidates);
      collect(json.module, candidates);
      collect(json.bin, candidates);
      collect(json.exports, candidates);
      // Files run by npm scripts ("worker": "tsx src/temporal/worker.ts").
      if (json.scripts && typeof json.scripts === 'object')
        for (const command of Object.values(json.scripts))
          if (typeof command === 'string')
            for (const m of command.matchAll(SCRIPT_FILE))
              candidates.push(`./${m[1].replace(/^\.\//, '')}`);
    } catch {
      continue;
    }
    for (const stem of [
      'index',
      'src/index',
      'App',
      'src/App',
      'app',
      'src/app',
      'src/main',
    ]) {
      candidates.push(`./${stem}`);
    }
    for (const id of wildcardEntries(dir, candidates, files)) entries.add(id);
    for (const candidate of candidates) {
      const resolved = resolver.resolve(
        `${prefix}package.json`,
        candidate.startsWith('.') ? candidate : `./${candidate}`,
      );
      const id = resolved ? idByPath.get(resolved) : undefined;
      if (id) entries.add(id);
    }
  }
  return entries;
}

/**
 * Folders of npm packages published for others to install: not private,
 * and they declare what they publish (main/module/exports/types).
 */
export function libraryDirs(configs: Map<string, string>): string[] {
  const dirs: string[] = [];
  for (const [path, text] of configs) {
    if (!path.endsWith('package.json')) continue;
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      if (json.private === true || typeof json.name !== 'string') continue;
      if (
        ['main', 'module', 'exports', 'types', 'typings'].some(
          (k) => json[k] !== undefined,
        )
      )
        dirs.push(
          path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
        );
    } catch {
      continue;
    }
  }
  return dirs;
}

/** package.json "exports": { "./*": "./src/*.tsx" } → every matching file is public. */
function wildcardEntries(
  dir: string,
  patterns: string[],
  files: { id: string; path: string }[],
): string[] {
  const ids: string[] = [];
  for (const pattern of patterns) {
    if (!pattern.includes('*')) continue;
    const clean = pattern.replace(/^\.\//, '');
    const body = clean.split('*').map(escapeRegex).join('.*');
    const regex = new RegExp(`^${dir ? `${escapeRegex(dir)}/` : ''}${body}$`);
    for (const file of files) if (regex.test(file.path)) ids.push(file.id);
  }
  return ids;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collect(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') {
    for (const inner of Object.values(value as Record<string, unknown>))
      collect(inner, out);
  }
}

function describeKind(kind: CodeSymbolKind): string {
  switch (kind) {
    case CodeSymbolKind.FUNCTION:
      return 'Function';
    case CodeSymbolKind.CLASS:
      return 'Class';
    case CodeSymbolKind.VARIABLE:
      return 'Constant';
    case CodeSymbolKind.ENUM:
      return 'Enum';
    case CodeSymbolKind.INTERFACE:
      return 'Interface';
    case CodeSymbolKind.TYPE_ALIAS:
      return 'Type';
    default:
      return 'Symbol';
  }
}

// ─── duplicates ─────────────────────────────────────────────────────────────

const BANDS = 16;
const ROWS = 4;
const SEEDS = Array.from({ length: BANDS * ROWS }, (_, i) =>
  fnv1a(`seed-${i}`),
);

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function findDuplicates(symbols: GraphSymbol[]): FindingDraft[] {
  const candidates = symbols
    .filter(
      (s) =>
        (s.kind === CodeSymbolKind.FUNCTION ||
          s.kind === CodeSymbolKind.METHOD) &&
        s.fingerprint &&
        (s.tokenCount ?? 0) >= EXACT_MIN_TOKENS &&
        !isTestPath(s.filePath) &&
        !isFrozenCopy(s.filePath) &&
        !s.filePath.endsWith('.d.ts'),
    )
    .sort(
      (a, b) =>
        a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine,
    );

  const findings: FindingDraft[] = [];
  const reported = new Set<string>();

  // Exact: same normalised logic.
  const groups = new Map<string, GraphSymbol[]>();
  for (const s of candidates) {
    const list = groups.get(s.fingerprint as string) ?? [];
    list.push(s);
    groups.set(s.fingerprint as string, list);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [original, ...copies] = group;
    for (const copy of copies) {
      reported.add(copy.id);
      reported.add(original.id);
      // Same shape is not the same code: updateUserLastActiveOn and
      // updateUserLastLoggedOn differ only in a field name. HIGH only when
      // the names and values match too; otherwise "similar structure".
      const same = !!copy.exactHash && copy.exactHash === original.exactHash;
      findings.push(
        same
          ? duplicate(copy, original, 1, FindingConfidence.HIGH)
          : duplicate(copy, original, 1, FindingConfidence.MEDIUM, true),
      );
    }
  }

  // Near: MinHash + LSH over 5-token shingles, verified with exact Jaccard.
  const near = candidates.filter(
    (s) =>
      (s.tokenCount ?? 0) >= NEAR_MIN_TOKENS &&
      !reported.has(s.id) &&
      // Pages (terms, privacy…) share a layout but not logic.
      !isRouteFile(s.filePath) &&
      s.shingles?.length,
  );
  const signatures = new Map<string, number[]>();
  for (const s of near) {
    const sig = SEEDS.map((seed) => {
      let min = 0xffffffff;
      for (const sh of s.shingles as number[]) {
        const v = fmix(sh ^ seed);
        if (v < min) min = v;
      }
      return min;
    });
    signatures.set(s.id, sig);
  }
  const buckets = new Map<string, GraphSymbol[]>();
  for (const s of near) {
    const sig = signatures.get(s.id) as number[];
    for (let b = 0; b < BANDS; b++) {
      const key = `${b}:${sig.slice(b * ROWS, b * ROWS + ROWS).join(',')}`;
      const list = buckets.get(key) ?? [];
      list.push(s);
      buckets.set(key, list);
    }
  }
  const best = new Map<string, { other: GraphSymbol; similarity: number }>();
  const checked = new Set<string>();
  for (const bucket of buckets.values()) {
    if (bucket.length < 2 || bucket.length > 50) continue;
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const [a, b] = [bucket[i], bucket[j]];
        const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        if (checked.has(key)) continue;
        checked.add(key);
        const ratio = (a.tokenCount ?? 1) / (b.tokenCount ?? 1);
        if (ratio < 0.75 || ratio > 1.33) continue;
        const similarity = jaccard(
          a.shingles as number[],
          b.shingles as number[],
        );
        if (similarity < NEAR_THRESHOLD) continue;
        // Report the later one, pointing at the earlier one.
        const order =
          a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine;
        const [original, copy] = order < 0 ? [a, b] : [b, a];
        const current = best.get(copy.id);
        if (!current || current.similarity < similarity)
          best.set(copy.id, { other: original, similarity });
      }
    }
  }
  const byId = new Map(near.map((s) => [s.id, s]));
  for (const [copyId, { other, similarity }] of best) {
    findings.push(
      duplicate(
        byId.get(copyId) as GraphSymbol,
        other,
        Math.round(similarity * 100) / 100,
        FindingConfidence.MEDIUM,
      ),
    );
  }
  return cap(findings);
}

function duplicate(
  copy: GraphSymbol,
  original: GraphSymbol,
  similarity: number,
  confidence: FindingConfidence,
  /** Same shape, different names or values (a template, not a copy). */
  shapeOnly = false,
): FindingDraft {
  const pct = Math.round(similarity * 100);
  const a = `${copy.qualifiedName} (${copy.filePath}:${copy.startLine})`;
  const b = `${original.qualifiedName} (${original.filePath}:${original.startLine})`;
  return {
    type: FindingType.DUPLICATE,
    confidence,
    fileId: copy.fileId,
    symbolId: copy.id,
    relatedSymbolId: original.id,
    similarity,
    message: shapeOnly
      ? `${a} has a similar structure to ${b}, with different names or values. A shared helper could cover both.`
      : similarity === 1
        ? `${a} has the same logic as ${b}. Reuse one of them.`
        : `${a} is ${pct}% similar to ${b}. Consider reusing it.`,
    details: {
      path: copy.filePath,
      line: copy.startLine,
      originalPath: original.filePath,
      originalLine: original.startLine,
      tokens: copy.tokenCount ?? 0,
      ...(shapeOnly ? { reason: 'similar_structure' } : {}),
    },
  };
}

function jaccard(a: number[], b: number[]): number {
  const setA = new Set(a);
  let shared = 0;
  for (const x of new Set(b)) if (setA.has(x)) shared++;
  return shared / (setA.size + new Set(b).size - shared);
}

// ─── API calls ──────────────────────────────────────────────────────────────

function findApiCalls(graph: CodeGraph): FindingDraft[] {
  const symbolById = new Map(graph.symbols.map((s) => [s.id, s]));
  const findings: FindingDraft[] = [];
  for (const call of graph.apiCalls) {
    const symbol = symbolById.get(call.symbolId);
    if (!symbol || isTestPath(symbol.filePath)) continue;
    // One-off scripts and seeds may loop over calls on purpose.
    if (
      /(^|\/)(scripts|seeds?)\/|(^|\/)seed\.[cm]?[jt]s$/.test(symbol.filePath)
    ) {
      continue;
    }
    const where = `${symbol.filePath}:${call.line}`;
    findings.push({
      type: FindingType.API_CALL,
      confidence:
        call.kind === 'loop' ? FindingConfidence.MEDIUM : FindingConfidence.LOW,
      fileId: symbol.fileId,
      symbolId: symbol.id,
      message:
        call.kind === 'loop'
          ? `${call.callee}() runs once per item inside a loop in ${symbol.qualifiedName} (${where}). Batch it, or fetch once outside the loop (N+1).`
          : `${call.callee}() is called ${call.count}× with the same arguments in ${symbol.qualifiedName} (${where}). Reuse the first result.`,
      details: {
        reason: call.kind === 'loop' ? 'call_in_loop' : 'repeated_call',
        callee: call.callee,
        path: symbol.filePath,
        line: call.line,
      },
    });
  }
  return cap(findings);
}

const RANK: Record<FindingConfidence, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
function cap(findings: FindingDraft[]): FindingDraft[] {
  return findings
    .sort((a, b) => RANK[a.confidence] - RANK[b.confidence])
    .slice(0, MAX_PER_TYPE);
}
