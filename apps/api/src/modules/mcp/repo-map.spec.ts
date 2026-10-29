import { areasOf, buildRepoMap, type MapFile } from './repo-map';

const file = (path: string, loc = 10): MapFile => ({ id: path, path, loc });

describe('areasOf', () => {
  it('keeps small folders whole and splits big ones', () => {
    const files = [
      ...Array.from({ length: 20 }, (_, i) =>
        file(`apps/api/src/auth/f${i}.ts`),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        file(`apps/api/src/billing/f${i}.ts`),
      ),
      file('apps/web/app/page.tsx', 50),
      file('README.ts', 1),
    ];
    expect(areasOf(files)).toEqual([
      { path: '.', files: 1, loc: 1 },
      { path: 'apps/api/src/auth', files: 20, loc: 200 },
      { path: 'apps/api/src/billing', files: 10, loc: 100 },
      { path: 'apps/web', files: 1, loc: 50 },
    ]);
  });
});

describe('buildRepoMap', () => {
  it('lists areas with their most used code, entry points, tests and stack', () => {
    const files = [
      file('src/main.ts', 20),
      file('src/app.module.ts'),
      file('src/auth/auth.module.ts'),
      file('src/auth/auth.controller.ts', 80),
      file('src/auth/auth.service.ts', 120),
      file('src/auth/auth.service.spec.ts', 60),
      file('test/auth.e2e-spec.ts', 40),
    ];
    const text = buildRepoMap({
      name: 'acme/shop',
      commit: 'abcdef1234',
      files,
      symbols: [
        {
          fileId: 'src/auth/auth.service.ts',
          qualifiedName: 'AuthService.login',
          kind: 'METHOD',
          usedBy: 4,
        },
      ],
    }).join('\n');
    expect(text).toContain(
      '# Map of acme/shop (scan abcdef1): 7 files, 340 lines of code',
    );
    expect(text).toContain('- src/  5 files, 240 loc · AuthService.login (4)');
    expect(text).toContain('- Entry files: src/main.ts');
    expect(text).toContain(
      '- API routes: 1 file, e.g. src/auth/auth.controller.ts',
    );
    expect(text).toContain(
      '- AuthService.login (method, used by 4) · src/auth/auth.service.ts',
    );
    expect(text).toContain(
      '## Tests: 2 files · *.e2e-spec.* (end to end) (1), *.spec.* next to code (1)',
    );
    expect(text).toContain('## Stack spotted: NestJS (2 modules)');
  });
});

describe('buildRepoMap noise (0046)', () => {
  it('skips names used once or unexported; describes such areas by files', () => {
    const text = buildRepoMap({
      name: 'acme/shop',
      commit: null,
      files: [
        file('src/auth/auth.service.ts', 50),
        file('scripts/bench.ts', 30),
        file('web/app/ask/page.tsx', 40),
      ],
      symbols: [
        {
          fileId: 'src/auth/auth.service.ts',
          qualifiedName: 'AuthService',
          kind: 'CLASS',
          usedBy: 5,
          exported: true,
        },
        {
          fileId: 'src/auth/auth.service.ts',
          qualifiedName: 'once',
          kind: 'FUNCTION',
          usedBy: 1,
          exported: true,
        },
        {
          fileId: 'scripts/bench.ts',
          qualifiedName: 'arg',
          kind: 'VARIABLE',
          usedBy: 4,
          exported: false,
        },
      ],
    }).join('\n');
    expect(text).toContain('AuthService (5)');
    expect(text).not.toContain('once (1)');
    expect(text).not.toContain('arg (4)');
    expect(text).toContain('- scripts/  1 file, 30 loc · files: bench');
    expect(text).toContain('files: ask');
  });

  it('names the smaller areas instead of hiding them', () => {
    const files = Array.from({ length: 33 }, (_, i) =>
      file(`mod${String(i).padStart(2, '0')}/x.ts`, 100 - i),
    );
    const text = buildRepoMap({
      name: 'a/b',
      commit: null,
      files,
      symbols: [],
    }).join('\n');
    expect(text).toContain('- smaller areas: mod30/, mod31/, mod32/');
  });
});

describe('buildRepoMap for Python', () => {
  it('spots Python entry points, routes, pytest files and Django', () => {
    const files: MapFile[] = [
      'manage.py',
      'shop/views.py',
      'shop/models.py',
      'api/routers/items.py',
      'shop/tests/test_views.py',
    ].map((path, i) => ({ id: `f${i}`, path, loc: 10 }));
    const map = buildRepoMap({
      name: 'acme/shop',
      commit: null,
      files,
      symbols: [],
    }).join('\n');
    expect(map).toContain('Entry files: manage.py');
    expect(map).toContain('shop/views.py');
    expect(map).toContain('api/routers/items.py');
    expect(map).toContain('pytest files (test_*.py) (1)');
    expect(map).toContain('Django');
    expect(map).toContain('Python (4 files)');
  });
});

describe('buildRepoMap with example apps', () => {
  it('describes the library, with examples as one line', () => {
    const files = [
      file('index.js', 9),
      file('lib/application.js', 600),
      file('lib/express.js', 80),
      file('examples/auth/index.js', 111),
      file('examples/mvc/index.js', 90),
      file('examples/mvc/controllers/user.js', 40),
    ];
    const text = buildRepoMap({
      name: 'expressjs/express',
      commit: null,
      files,
      symbols: [
        {
          fileId: 'examples/mvc/index.js',
          qualifiedName: 'app',
          kind: 'VARIABLE',
          usedBy: 12,
          exported: true,
        },
      ],
    }).join('\n');
    expect(text).toContain('- lib/  2 files, 680 loc');
    expect(text).toContain(
      '- examples/  2 example apps, 3 files, 241 loc (how to use it, not the code itself)',
    );
    expect(text).not.toMatch(/Entry files: .*examples/);
    expect(text).not.toContain('Most used code');
  });
});
