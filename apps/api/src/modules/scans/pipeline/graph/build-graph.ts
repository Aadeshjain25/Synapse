import { CodeSymbolKind, SymbolEdgeKind } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { ImportResolver } from './resolve-imports';
import type { FileAnalysis, ParsedReference, ParsedSymbol } from './types';

export interface GraphFile {
  id: string;
  path: string;
  analysis: FileAnalysis;
}

export interface GraphSymbol extends ParsedSymbol {
  id: string;
  fileId: string;
  filePath: string;
}

export interface GraphEdge {
  fromSymbolId: string;
  toSymbolId: string;
  kind: SymbolEdgeKind;
  line: number;
}

export interface GraphImport {
  fromFileId: string;
  toFileId: string;
  specifier: string;
  line: number;
}

export interface CodeGraph {
  symbols: GraphSymbol[];
  edges: GraphEdge[];
  imports: GraphImport[];
  /** Symbol id → ids of files whose module-level code uses it (top-level calls, describe() blocks…). */
  usedAtTopLevel: Map<string, Set<string>>;
  /** Files whose whole module object is used (dynamic import, namespace passed around). */
  wholeModuleUsed: Set<string>;
  /** Number of references that pointed at a symbol in this repo. */
  resolvedReferences: number;
  /** `export … from` links: what a barrel/entry file re-publishes (names null = everything). */
  reExports: { fromFileId: string; toFileId: string; names: string[] | null }[];
  /** Possibly wasteful network/database calls, by symbol. */
  apiCalls: {
    symbolId: string;
    kind: 'loop' | 'repeat';
    callee: string;
    line: number;
    count?: number;
  }[];
}

interface FileIndex {
  file: GraphFile;
  symbolIds: string[];
  topLevel: Map<string, string>;
  methods: Map<string, Map<string, string>>;
  bindings: Map<string, { target: string | null; imported: string }>;
}

type Resolved = { symbol: string } | { namespace: string } | null;

/**
 * Connects per-file parse results into one graph: assigns ids, resolves every
 * reference through imports/re-exports/class fields to a declaration, and
 * records file → file imports. Unresolvable references (external packages,
 * dynamic access) are dropped: we only claim what the code shows.
 */
export function buildGraph(
  files: GraphFile[],
  resolver: ImportResolver,
): CodeGraph {
  const symbols: GraphSymbol[] = [];
  const byPath = new Map<string, FileIndex>();
  const symbolById = new Map<string, GraphSymbol>();

  for (const file of files) {
    const index: FileIndex = {
      file,
      symbolIds: [],
      topLevel: new Map(),
      methods: new Map(),
      bindings: new Map(),
    };
    for (const parsed of file.analysis.symbols) {
      const symbol: GraphSymbol = {
        ...parsed,
        id: randomUUID(),
        fileId: file.id,
        filePath: file.path,
      };
      symbols.push(symbol);
      symbolById.set(symbol.id, symbol);
      index.symbolIds.push(symbol.id);
      if (parsed.className) {
        let members = index.methods.get(parsed.className);
        if (!members)
          index.methods.set(
            parsed.className,
            (members = new Map<string, string>()),
          );
        if (!members.has(parsed.name)) members.set(parsed.name, symbol.id);
      } else if (!index.topLevel.has(parsed.name)) {
        index.topLevel.set(parsed.name, symbol.id);
      }
    }
    byPath.set(file.path, index);
  }

  // Exported names point at their declarations.
  for (const index of byPath.values()) {
    for (const [exported, local] of index.file.analysis.exportAliases) {
      const id = index.topLevel.get(local);
      if (id && exported !== local)
        index.topLevel.set(`export:${exported}`, id);
      const symbol = id ? symbolById.get(id) : undefined;
      if (symbol) symbol.exported = true;
    }
  }

  const imports: GraphImport[] = [];
  const importSeen = new Set<string>();
  const wholeModuleUsed = new Set<string>();

  for (const index of byPath.values()) {
    for (const imp of index.file.analysis.imports) {
      const target = resolver.resolve(index.file.path, imp.specifier);
      const targetIndex = target ? byPath.get(target) : undefined;
      for (const binding of imp.bindings) {
        // Python `from pkg import name` where pkg/name.py is a module: bind
        // the module, and count it as an import of that file too.
        const submodule =
          imp.submodules && binding.imported !== '*'
            ? resolver.resolve(
                index.file.path,
                `${imp.specifier}${imp.specifier.endsWith('.') ? '' : '.'}${binding.imported}`,
              )
            : null;
        const subIndex = submodule ? byPath.get(submodule) : undefined;
        if (submodule && subIndex && subIndex !== index) {
          index.bindings.set(binding.local, {
            target: submodule,
            imported: '*',
          });
          const key = `${index.file.id}>${subIndex.file.id}`;
          if (!importSeen.has(key)) {
            importSeen.add(key);
            imports.push({
              fromFileId: index.file.id,
              toFileId: subIndex.file.id,
              specifier: `${imp.specifier}.${binding.imported}`,
              line: imp.line,
            });
          }
          continue;
        }
        if (binding.local) {
          index.bindings.set(binding.local, {
            target: target ?? null,
            imported: binding.imported,
          });
        } else if (targetIndex) {
          wholeModuleUsed.add(targetIndex.file.id);
        }
      }
      if (!targetIndex || targetIndex === index) continue;
      const key = `${index.file.id}>${targetIndex.file.id}`;
      if (importSeen.has(key)) continue;
      importSeen.add(key);
      imports.push({
        fromFileId: index.file.id,
        toFileId: targetIndex.file.id,
        specifier: imp.specifier,
        line: imp.line,
      });
    }
  }

  const exportCache = new Map<string, Resolved>();
  const resolveExport = (path: string, name: string, depth = 0): Resolved => {
    const key = `${path}#${name}`;
    if (exportCache.has(key)) return exportCache.get(key) ?? null;
    exportCache.set(key, null); // cycle guard
    const index = byPath.get(path);
    let result: Resolved = null;
    if (index && depth < 8) {
      const aliased = index.topLevel.get(`export:${name}`);
      const direct = index.topLevel.get(name);
      const candidate = aliased ?? direct;
      const symbol = candidate ? symbolById.get(candidate) : undefined;
      if (name === 'default') {
        const def = index.symbolIds
          .map((id) => symbolById.get(id))
          .find((s) => s?.isDefault);
        if (aliased) result = { symbol: aliased };
        else if (def) result = { symbol: def.id };
      } else if (symbol?.exported || (symbol && path.endsWith('.py'))) {
        // Python can import any module-level name, _private ones included.
        result = { symbol: symbol.id };
      }
      if (!result) {
        for (const re of index.file.analysis.reExports) {
          const target = resolver.resolve(path, re.specifier);
          if (!target) continue;
          if (re.names === null) {
            if (name === 'default') continue;
            result = resolveExport(target, name, depth + 1);
          } else {
            const entry = re.names.find((n) => n.exported === name);
            if (!entry) continue;
            result =
              entry.imported === '*'
                ? { namespace: target }
                : resolveExport(target, entry.imported, depth + 1);
          }
          if (result) break;
        }
      }
    }
    exportCache.set(key, result);
    return result;
  };

  const resolveName = (index: FileIndex, name: string): Resolved => {
    const local = index.topLevel.get(name);
    if (local) return { symbol: local };
    const binding = index.bindings.get(name);
    if (!binding?.target) return null;
    if (binding.imported === '*') return { namespace: binding.target };
    return resolveExport(binding.target, binding.imported);
  };

  const memberOfClass = (classId: string, member: string): string | null => {
    const cls = symbolById.get(classId);
    if (!cls || cls.kind !== CodeSymbolKind.CLASS) return null;
    return byPath.get(cls.filePath)?.methods.get(cls.name)?.get(member) ?? null;
  };

  const resolveReference = (
    index: FileIndex,
    from: GraphSymbol | null,
    ref: ParsedReference,
  ): string | null => {
    const target = ref.target;
    const className =
      from?.className ??
      (from?.kind === CodeSymbolKind.CLASS ? from.name : undefined);
    switch (target.type) {
      case 'name': {
        const resolved = resolveName(index, target.name);
        if (resolved && 'namespace' in resolved) {
          const ns = byPath.get(resolved.namespace);
          if (ns) wholeModuleUsed.add(ns.file.id);
          return null;
        }
        return resolved?.symbol ?? null;
      }
      case 'this':
        return className
          ? (index.methods.get(className)?.get(target.member) ?? null)
          : null;
      case 'field': {
        if (!className) return null;
        const typeName = index.file.analysis.fieldTypes
          .get(className)
          ?.get(target.field);
        if (!typeName) return null;
        const cls = resolveName(index, typeName);
        return cls && 'symbol' in cls
          ? memberOfClass(cls.symbol, target.member)
          : null;
      }
      case 'typed': {
        const cls = resolveName(index, target.typeName);
        return cls && 'symbol' in cls
          ? memberOfClass(cls.symbol, target.member)
          : null;
      }
      case 'member': {
        const object = resolveName(index, target.object);
        if (!object) return null;
        if ('namespace' in object) {
          const inner = resolveExport(object.namespace, target.member);
          return inner && 'symbol' in inner ? inner.symbol : null;
        }
        return memberOfClass(object.symbol, target.member);
      }
    }
  };

  const edges = new Map<string, GraphEdge>();
  const usedAtTopLevel = new Map<string, Set<string>>();
  let resolvedReferences = 0;

  for (const index of byPath.values()) {
    for (const ref of index.file.analysis.references) {
      const fromId = ref.from === null ? null : index.symbolIds[ref.from];
      const from = fromId ? (symbolById.get(fromId) ?? null) : null;
      const to = resolveReference(index, from, ref);
      if (!to || to === fromId) continue;
      resolvedReferences++;
      if (!fromId) {
        let users = usedAtTopLevel.get(to);
        if (!users) usedAtTopLevel.set(to, (users = new Set()));
        users.add(index.file.id);
        continue;
      }
      const key = `${fromId}>${to}>${ref.kind}`;
      if (!edges.has(key)) {
        edges.set(key, {
          fromSymbolId: fromId,
          toSymbolId: to,
          kind: ref.kind,
          line: ref.line,
        });
      }
    }
  }

  const apiCalls: CodeGraph['apiCalls'] = [];
  for (const index of byPath.values()) {
    for (const call of index.file.analysis.apiCalls) {
      const symbolId = index.symbolIds[call.symbol];
      if (symbolId) {
        apiCalls.push({
          symbolId,
          kind: call.kind,
          callee: call.callee,
          line: call.line,
          count: call.count,
        });
      }
    }
  }

  const reExports: CodeGraph['reExports'] = [];
  for (const index of byPath.values()) {
    for (const re of index.file.analysis.reExports) {
      const target = resolver.resolve(index.file.path, re.specifier);
      const targetIndex = target ? byPath.get(target) : undefined;
      if (!targetIndex) continue;
      reExports.push({
        fromFileId: index.file.id,
        toFileId: targetIndex.file.id,
        names: re.names
          ? re.names.filter((n) => n.imported !== '*').map((n) => n.imported)
          : null,
      });
      if (re.names?.some((n) => n.imported === '*')) {
        reExports.push({
          fromFileId: index.file.id,
          toFileId: targetIndex.file.id,
          names: null,
        });
      }
    }
  }

  return {
    symbols,
    apiCalls,
    reExports,
    edges: [...edges.values()],
    imports,
    usedAtTopLevel,
    wholeModuleUsed,
    resolvedReferences,
  };
}
