import {
  formatCommands,
  packageRoots,
  pythonCommands,
  workflowRuns,
} from './commands';

describe('repo commands', () => {
  it('finds monorepo package roots from scanned paths', () => {
    expect(
      packageRoots([
        'apps/api/src/main.ts',
        'apps/web/app/page.tsx',
        'packages/database/index.ts',
        'scripts/x.mjs',
      ]),
    ).toEqual(['', 'apps/api', 'apps/web', 'packages/database', 'scripts']);
    expect(
      packageRoots(['frontend/src/App.tsx', 'backend/app/main.py', 'x.ts']),
    ).toEqual(['', 'backend', 'frontend']);
  });

  it('reads run steps, including block scalars', () => {
    const yml = [
      'jobs:',
      '  ci:',
      '    steps:',
      '      - run: pnpm install --frozen-lockfile',
      '      - name: Test',
      '        run: |',
      '          pnpm lint',
      '          pnpm test',
      '      - run: echo done',
    ].join('\n');
    expect(workflowRuns(yml)).toEqual([
      'pnpm install --frozen-lockfile',
      'pnpm lint',
      'pnpm test',
    ]);
  });

  it('lists useful scripts with the right package manager', () => {
    const text = formatCommands(
      [
        {
          root: '',
          packageManager: 'pnpm@9.0.0',
          scripts: {
            build: 'turbo build',
            postinstall: 'x',
            lint: 'turbo lint',
          },
        },
        {
          root: 'apps/api',
          name: 'api',
          scripts: {
            test: 'jest',
            'test:watch': 'jest --watch',
            'test:e2e': 'jest -c e2e.json',
          },
        },
      ],
      [{ path: '.github/workflows/ci.yml', text: '      - run: pnpm test' }],
    ).join('\n');
    expect(text).toContain(
      '- root (pnpm): build `pnpm build` · lint `pnpm lint`',
    );
    expect(text).toContain(
      '- apps/api: test `pnpm --filter api test` · test:e2e `pnpm --filter api test:e2e`',
    );
    expect(text).toContain('- CI .github/workflows/ci.yml runs: `pnpm test`');
    expect(text).not.toContain('postinstall');
  });

  it('npm: runs scripts inside the package folder', () => {
    const text = formatCommands(
      [{ root: 'server', scripts: { test: 'vitest' } }],
      [],
    ).join('\n');
    expect(text).toContain('test `cd server && npm run test`');
  });
});

describe('pythonCommands', () => {
  it('runs pytest from the folder that holds the tests', () => {
    expect(
      pythonCommands(['backend/tests/test_a.py', 'backend/app/a.py']),
    ).toEqual(['- backend (Python): test `cd backend && python -m pytest`']);
    expect(pythonCommands(['tests/test_a.py', 'pkg/b_test.py'])).toEqual([
      '- root (Python): test `python -m pytest`',
    ]);
    expect(pythonCommands(['app/main.py'])).toEqual([]);
  });

  it('shows Python commands even without a package.json', () => {
    expect(formatCommands([], [], pythonCommands(['tests/test_a.py']))).toEqual(
      [
        '',
        '## Commands (from package.json, the repo layout and CI; CI is what must pass)',
        '- root (Python): test `python -m pytest`',
      ],
    );
  });
});
