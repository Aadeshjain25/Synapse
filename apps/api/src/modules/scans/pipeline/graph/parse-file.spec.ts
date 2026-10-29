import { CodeSymbolKind, SymbolEdgeKind } from '@prisma/client';

import { parseFile } from './parse-file';

const names = (src: string, path = 'a.ts') =>
  parseFile(path, src).symbols.map((s) => `${s.kind}:${s.qualifiedName}`);

describe('parseFile', () => {
  it('finds functions, classes, methods, types, enums and variables with lines', () => {
    const analysis = parseFile(
      'a.ts',
      [
        'export function a() {}',
        'export const b = () => 1;',
        'const c = 3;',
        'export class D {',
        '  m() {}',
        '  private p = () => 2;',
        '}',
        'interface E {}',
        'type F = string;',
        'enum G { X }',
      ].join('\n'),
    );
    expect(analysis.symbols.map((s) => `${s.kind}:${s.qualifiedName}`)).toEqual(
      [
        'FUNCTION:a',
        'FUNCTION:b',
        'VARIABLE:c',
        'CLASS:D',
        'METHOD:D.m',
        'METHOD:D.p',
        'INTERFACE:E',
        'TYPE_ALIAS:F',
        'ENUM:G',
      ],
    );
    const d = analysis.symbols.find((s) => s.name === 'D');
    expect(d).toMatchObject({ startLine: 4, endLine: 7, exported: true });
    expect(analysis.symbols.find((s) => s.name === 'p')?.isPrivate).toBe(true);
    expect(analysis.symbols.find((s) => s.name === 'c')?.exported).toBe(false);
  });

  it('skips overload signatures and treats wrapped arrows as functions', () => {
    expect(
      names(
        'function f(a: string): void;\nfunction f(a: any) {}\nexport const C = memo(() => null);',
      ),
    ).toEqual(['FUNCTION:f', 'FUNCTION:C']);
  });

  it('records default exports and export aliases', () => {
    const analysis = parseFile(
      'a.tsx',
      'function Page() { return <div/> }\nexport default Page;\nconst x = 1;\nexport { x as y };',
    );
    expect(analysis.exportAliases.get('default')).toBe('Page');
    expect(analysis.exportAliases.get('y')).toBe('x');
    const anon = parseFile('b.ts', 'export default function () {}');
    expect(anon.symbols[0]).toMatchObject({
      name: 'default',
      isDefault: true,
      exported: true,
    });
  });

  it('reads imports, re-exports, require and dynamic import', () => {
    const analysis = parseFile(
      'a.ts',
      [
        "import def, { a as b, c } from './x';",
        "import * as ns from '../y';",
        "export { z } from './z';",
        "export * from './all';",
        "const { q } = require('./q');",
        "const lazy = () => import('./lazy');",
      ].join('\n'),
    );
    const bySpec = Object.fromEntries(
      analysis.imports.map((i) => [i.specifier, i.bindings]),
    );
    expect(bySpec['./x']).toEqual([
      { imported: 'default', local: 'def' },
      { imported: 'a', local: 'b' },
      { imported: 'c', local: 'c' },
    ]);
    expect(bySpec['../y']).toEqual([{ imported: '*', local: 'ns' }]);
    expect(bySpec['./q']).toEqual([{ imported: 'q', local: 'q' }]);
    expect(bySpec['./lazy']).toEqual([{ imported: '*', local: '' }]);
    expect(analysis.reExports).toEqual([
      { specifier: './z', names: [{ imported: 'z', exported: 'z' }] },
      { specifier: './all', names: null },
    ]);
  });

  it('attributes references to the declaration that makes them', () => {
    const analysis = parseFile(
      'a.ts',
      [
        "import { helper } from './h';",
        'export function run() { helper(); return Thing; }',
        'setup(run);',
      ].join('\n'),
    );
    const refs = analysis.references.map((r) => ({
      from: r.from === null ? null : analysis.symbols[r.from].name,
      target: r.target,
      kind: r.kind,
    }));
    expect(refs).toEqual(
      expect.arrayContaining([
        {
          from: 'run',
          target: { type: 'name', name: 'helper' },
          kind: SymbolEdgeKind.CALLS,
        },
        {
          from: 'run',
          target: { type: 'name', name: 'Thing' },
          kind: SymbolEdgeKind.REFERENCES,
        },
        {
          from: null,
          target: { type: 'name', name: 'setup' },
          kind: SymbolEdgeKind.CALLS,
        },
        {
          from: null,
          target: { type: 'name', name: 'run' },
          kind: SymbolEdgeKind.REFERENCES,
        },
      ]),
    );
    // declaration names are not references
    expect(
      refs.some(
        (r) =>
          r.target.type === 'name' &&
          r.target.name === 'run' &&
          r.from === 'run',
      ),
    ).toBe(false);
  });

  it('understands this.method(), injected fields (NestJS) and JSX components', () => {
    const analysis = parseFile(
      'a.tsx',
      [
        'class Svc {',
        '  constructor(private readonly repo: UserRepo) {}',
        '  a() { this.b(); this.repo.find(); }',
        '  b() {}',
        '}',
        'export const View = () => <Card title="x" />;',
      ].join('\n'),
    );
    expect(analysis.fieldTypes.get('Svc')?.get('repo')).toBe('UserRepo');
    const targets = analysis.references.map((r) => r.target);
    expect(targets).toEqual(
      expect.arrayContaining([
        { type: 'this', member: 'b' },
        { type: 'field', field: 'repo', member: 'find' },
        { type: 'name', name: 'Card' },
      ]),
    );
    expect(targets).not.toContainEqual({ type: 'name', name: 'title' });
  });

  it('records extends/implements and decorators', () => {
    const analysis = parseFile(
      'a.ts',
      '@Controller()\nclass A extends Base implements I {\n  @Get() list() {}\n}',
    );
    const a = analysis.symbols.find((s) => s.name === 'A');
    expect(a?.decorators).toEqual(['Controller']);
    expect(analysis.symbols.find((s) => s.name === 'list')?.decorators).toEqual(
      ['Get'],
    );
    const kinds = analysis.references
      .filter((r) => r.kind !== SymbolEdgeKind.CALLS)
      .map((r) => r.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        SymbolEdgeKind.EXTENDS,
        SymbolEdgeKind.IMPLEMENTS,
      ]),
    );
  });

  it('handles CommonJS exports', () => {
    const analysis = parseFile(
      'a.js',
      'function a() {}\nexports.b = function () {};\nmodule.exports = { a };',
    );
    expect(analysis.symbols.map((s) => s.name)).toEqual(['a', 'b']);
    expect(analysis.exportAliases.get('a')).toBe('a');
    expect(analysis.symbols[1]).toMatchObject({
      kind: CodeSymbolKind.FUNCTION,
      exported: true,
    });
  });

  it('turns module-level routes and middleware into symbols', () => {
    const analysis = parseFile(
      'server.ts',
      [
        "import cors from 'cors';",
        "import users from './users';",
        'const app = express();',
        'app.use(cors());',
        "app.use('/users', users);",
        "app.post('/api/search', async (req, res) => {",
        '  const client = await getClient(process.env.QUEUE);',
        "  res.status(400).json({ error: 'city is required' });",
        '});',
        "app.get('/health', () => ok());",
        'app.listen(3000);',
      ].join('\n'),
    );
    const routes = analysis.symbols.filter((s) =>
      s.decorators.includes('route'),
    );
    expect(routes.map((s) => [s.name, s.startLine, s.endLine])).toEqual([
      ['USE cors', 4, 4],
      ['USE /users', 5, 5],
      ['POST /api/search', 6, 9],
      ['GET /health', 10, 10],
    ]);
    const post = routes[2];
    expect(post?.words).toContain('route');
    expect(post?.words).toContain('city');
    expect(post?.words).toContain('config');
    // The router passed to app.use is used by that route, not by nobody.
    const index = analysis.symbols.indexOf(routes[1]);
    expect(
      analysis.references.some(
        (r) =>
          r.from === index &&
          r.target.type === 'name' &&
          r.target.name === 'users',
      ),
    ).toBe(true);
  });

  it('reads methods assigned to objects and prototypes', () => {
    const analysis = parseFile(
      'lib/application.js',
      [
        'var app = exports = module.exports = {};',
        'app.use = function use(fn) {',
        '  // mount middleware',
        '  return this.router.use(fn);',
        '};',
        'Router.prototype.handle = function handle(req, res) {',
        '  return next();',
        '};',
      ].join('\n'),
    );
    expect(
      analysis.symbols
        .filter((s) => s.kind === CodeSymbolKind.METHOD)
        .map((s) => [s.qualifiedName, s.startLine, s.endLine]),
    ).toEqual([
      ['app.use', 2, 5],
      ['Router.handle', 6, 8],
    ]);
    expect(analysis.symbols.find((s) => s.name === 'use')?.words).toContain(
      'middleware',
    );
  });

  it('reports syntax errors without throwing', () => {
    expect(parseFile('a.ts', 'function (').hadErrors).toBe(true);
  });
});
