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
