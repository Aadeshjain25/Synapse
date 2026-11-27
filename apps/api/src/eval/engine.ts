import { randomUUID } from 'node:crypto';

import { buildPlan, type PlanSymbol } from '../modules/mcp/plan';
import { isTestPath } from '../modules/scans/pipeline/cleanup/paths';
import {
  buildGraph,
  type GraphFile,
} from '../modules/scans/pipeline/graph/build-graph';
import { parseFile } from '../modules/scans/pipeline/graph/parse-file';
import { ImportResolver } from '../modules/scans/pipeline/graph/resolve-imports';
import {
  isSkippedPath,
  languageOf,
  PARSED_LANGUAGES,
} from '../modules/scans/pipeline/languages';
import { commits, listFiles, readFiles } from './git-snapshot';

const CONFIG_FILES = new Set([
  'tsconfig.json',
  'jsconfig.json',
  'package.json',
]);
const HISTORY = 400;

export interface Snapshot {
  files: { id: string; path: string }[];
  symbols: PlanSymbol[];
  importers: Map<string, string[]>;
  /** Symbol id → paths of the files whose code uses it (calls, references, top-level use). */
  callers: Map<string, Set<string>>;
  /** Source text by path (for impact checks). */
  contents: Map<string, string>;
}

/** The code graph at one commit, built exactly like a scan does (no database). */
export function snapshotAt(dir: string, sha: string): Snapshot {
  const all = listFiles(dir, sha).filter((p) => !isSkippedPath(p));
  const sources = all.filter((p) => {
    const lang = languageOf(p);
    return !!lang && PARSED_LANGUAGES.has(lang);
  });
  const configPaths = all.filter((p) =>
    CONFIG_FILES.has(p.slice(p.lastIndexOf('/') + 1)),
  );
  const contents = readFiles(dir, sha, [...sources, ...configPaths]);
  const configs = new Map<string, string>();
  for (const p of configPaths) {
    const text = contents.get(p);
    if (text !== undefined) configs.set(p, text);
  }
  const parsed: GraphFile[] = [];
  const files: { id: string; path: string }[] = [];
  for (const path of sources) {
    const text = contents.get(path);
    if (text === undefined) continue;
    const id = randomUUID();
    files.push({ id, path });
    try {
      parsed.push({ id, path, analysis: parseFile(path, text) });
    } catch {
      // Unparseable file: still listed, like a scan.
    }
  }
  const graph = buildGraph(parsed, new ImportResolver(new Set(all), configs));
  const usedBy = new Map<string, number>();
  for (const e of graph.edges)
    usedBy.set(e.toSymbolId, (usedBy.get(e.toSymbolId) ?? 0) + 1);
  const pathById = new Map(files.map((f) => [f.id, f.path]));
  const importers = new Map<string, string[]>();
  for (const imp of graph.imports) {
    const to = pathById.get(imp.toFileId);
    const from = pathById.get(imp.fromFileId);
    if (!to || !from) continue;
    const list = importers.get(to) ?? [];
    list.push(from);
    importers.set(to, list);
  }
  const callers = new Map<string, Set<string>>();
  const fileOfSymbol = new Map(graph.symbols.map((x) => [x.id, x.filePath]));
  const addCaller = (symbolId: string, path: string | undefined) => {
    if (!path) return;
    const set = callers.get(symbolId) ?? new Set<string>();
    set.add(path);
    callers.set(symbolId, set);
  };
  for (const e of graph.edges)
    addCaller(e.toSymbolId, fileOfSymbol.get(e.fromSymbolId));
  for (const [symbolId, fileIds] of graph.usedAtTopLevel)
    for (const fid of fileIds) addCaller(symbolId, pathById.get(fid));
  return {
    callers,
    contents,
    files,
    symbols: graph.symbols.map((s) => ({
      id: s.id,
      fileId: s.fileId,
      name: s.name,
      qualifiedName: s.qualifiedName,
      kind: s.kind,
      startLine: s.startLine,
      endLine: s.endLine,
      exported: s.exported,
      usedBy: usedBy.get(s.id) ?? 0,
      words: s.words ?? null,
    })),
    importers,
  };
}

/** History the engine may use for a case: only commits up to `sha` (no peeking at the answer). */
export function historyAt(dir: string, sha: string) {
  return commits(dir, sha, HISTORY)
    .filter((c) => c.parents.length === 1)
    .map((c) => ({
      title: c.subject,
      paths: c.paths.filter((p) => !isTestPath(p)),
    }))
    .filter((h) => h.paths.length > 0);
}

/** The ranked lists behind the last rankFiles() call (for tuning). */
export let lastLists: unknown;

/** The files plan_change would point at, best first. */
export function rankFiles(
  snapshot: Snapshot,
  task: string,
  history: { title: string; paths: string[] }[],
): string[] {
  const plan = buildPlan({
    task,
    hints: [],
    files: snapshot.files,
    symbols: snapshot.symbols,
    decisions: [],
    importers: snapshot.importers,
    deadCode: new Map(),
    history,
    limit: 10,
    debug: true,
  });
  lastLists = plan.lists;
  return plan.files.map((f) => f.path);
}
