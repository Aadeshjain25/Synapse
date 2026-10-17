import { SymbolEdgeKind } from '@prisma/client';

import { buildGraph, type GraphFile } from './build-graph';
import { parseFile } from './parse-file';
import { ImportResolver } from './resolve-imports';

function graph(sources: Record<string, string>) {
  const files: GraphFile[] = Object.entries(sources).map(([path, src], i) => ({
    id: `f${i}`,
    path,
    analysis: parseFile(path, src),
  }));
  const g = buildGraph(
    files,
    new ImportResolver(new Set(Object.keys(sources)), new Map()),
  );
  const name = (id: string) =>
    g.symbols.find((s) => s.id === id)?.qualifiedName;
  const edges = g.edges.map(
    (e) => `${name(e.fromSymbolId)} ${e.kind} ${name(e.toSymbolId)}`,
  );
  return { g, edges, name };
}

describe('buildGraph', () => {
  it('resolves calls through named, default and namespace imports', () => {
    const { edges } = graph({
      'util.ts': 'export function slug() {}\nexport default function fmt() {}',
      'a.ts': [
        "import fmt, { slug as s } from './util';",
        "import * as u from './util';",
        'export function run() { s(); fmt(); u.slug(); }',
      ].join('\n'),
    });
    expect(edges).toEqual(
      expect.arrayContaining([
        `run ${SymbolEdgeKind.CALLS} slug`,
        `run ${SymbolEdgeKind.CALLS} fmt`,
      ]),
    );
  });

  it('follows re-exports through barrel files', () => {
    const { edges } = graph({
      'lib/impl.ts': 'export function deep() {}',
      'lib/index.ts': "export * from './impl';",
      'a.ts': "import { deep } from './lib';\nexport const go = () => deep();",
    });
    expect(edges).toContain(`go ${SymbolEdgeKind.CALLS} deep`);
  });

  it('resolves NestJS-style injected services: this.service.method()', () => {
    const { edges } = graph({
      'users.service.ts': 'export class UsersService { find() {} }',
      'users.controller.ts': [
        "import { UsersService } from './users.service';",
        'export class UsersController {',
        '  constructor(private readonly users: UsersService) {}',
        '  list() { return this.users.find(); }',
        '}',
      ].join('\n'),
    });
    expect(edges).toContain(
      `UsersController.list ${SymbolEdgeKind.CALLS} UsersService.find`,
    );
    expect(edges).toContain(
      `UsersController ${SymbolEdgeKind.REFERENCES} UsersService`,
    );
  });

  it('records file imports once and top-level usage separately', () => {
    const { g, name } = graph({
      'a.ts':
        "import { b } from './b';\nimport { b as again } from './b';\nb();",
      'b.ts': 'export function b() {}',
    });
    expect(g.imports).toHaveLength(1);
    expect([...g.usedAtTopLevel.keys()].map(name)).toEqual(['b']);
    expect([...(g.usedAtTopLevel.values().next().value ?? [])]).toEqual(['f0']);
  });

  it('marks modules used dynamically as wholly used', () => {
    const { g } = graph({
      'a.ts': "export const load = () => import('./lazy');",
      'lazy.ts': 'export default function Lazy() {}',
    });
    expect(g.wholeModuleUsed.has('f1')).toBe(true);
  });

  it('ignores external packages and never links a symbol to itself', () => {
    const { g } = graph({
      'a.ts':
        "import { x } from 'react';\nexport function f(n: number): number { x(); return f(n - 1); }",
    });
    expect(g.edges).toHaveLength(0);
  });
});
