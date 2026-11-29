import type { CodeSymbolKind, SymbolEdgeKind } from '@prisma/client';

/** A declaration found in one file (before ids are assigned). */
export interface ParsedSymbol {
  name: string;
  /** "Class.method" for members, otherwise the name. */
  qualifiedName: string;
  kind: CodeSymbolKind;
  startLine: number;
  endLine: number;
  exported: boolean;
  /** `export default …` */
  isDefault: boolean;
  /** Enclosing class name for methods. */
  className?: string;
  /** Decorator names on the symbol (e.g. "Controller", "Get"). */
  decorators: string[];
  /** `private` / `#private` class members. */
  isPrivate: boolean;
  /** Hash of the normalised body, for duplicate detection (PR 5). */
  fingerprint?: string;
  /** Size of the normalised body. */
  tokenCount?: number;
  /** Words from its comments and string literals, for search. */
  words?: string;
  /** Token-kind shingles for near-duplicate search (PR 5). Not stored. */
  shingles?: number[];
  /**
   * Hash of the body with its real names and values kept (only the
   * function's own name is erased): equal = a copy, not just the same shape.
   * Not stored.
   */
  exactHash?: string;
}

export interface ImportBinding {
  /** "default", "*" (namespace) or the exported name. */
  imported: string;
  /** Name used inside this file. */
  local: string;
}

export interface ParsedImport {
  specifier: string;
  line: number;
  bindings: ImportBinding[];
  /**
   * Python `from pkg import name`: `name` may be a submodule (pkg/name.py)
   * rather than a name defined in pkg/__init__.py.
   */
  submodules?: boolean;
}

export interface ParsedReExport {
  specifier: string;
  /** null = `export * from` */
  names: { imported: string; exported: string }[] | null;
}

export type ReferenceTarget =
  /** a plain identifier: local declaration or import binding */
  | { type: 'name'; name: string }
  /** this.member inside a class */
  | { type: 'this'; member: string }
  /** this.field.member where the field's declared type is a class */
  | { type: 'field'; field: string; member: string }
  /** Name.member (namespace import or static member) */
  | { type: 'member'; object: string; member: string }
  /** value.member where `value` is a local/parameter of a known class type */
  | { type: 'typed'; typeName: string; member: string };

export interface ParsedReference {
  /** Index into the file's symbols; null for top-level module code. */
  from: number | null;
  target: ReferenceTarget;
  kind: SymbolEdgeKind;
  line: number;
}

export interface ParsedApiCall {
  /** Index into the file's symbols. */
  symbol: number;
  kind: 'loop' | 'repeat';
  callee: string;
  line: number;
  count?: number;
}

export interface FileAnalysis {
  symbols: ParsedSymbol[];
  imports: ParsedImport[];
  reExports: ParsedReExport[];
  /** exported name → local declaration name (`export { a as b }`, `export default a`). */
  exportAliases: Map<string, string>;
  references: ParsedReference[];
  /** class name → (field name → declared type name), for `this.field.method()`. */
  fieldTypes: Map<string, Map<string, string>>;
  /** Possibly wasteful network/database calls (cleanup scan). */
  apiCalls: ParsedApiCall[];
  /** True when the file couldn't be parsed cleanly. */
  hadErrors: boolean;
}
