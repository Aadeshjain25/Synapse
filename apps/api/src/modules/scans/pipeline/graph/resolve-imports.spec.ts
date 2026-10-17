import { ImportResolver, normalise } from './resolve-imports';

const files = new Set([
  'apps/web/lib/utils.ts',
  'apps/web/components/ui/button.tsx',
  'apps/web/app/page.tsx',
  'apps/api/src/auth/auth.service.ts',
  'apps/api/src/auth/index.ts',
  'apps/api/src/main.ts',
  'packages/database/src/index.ts',
  'packages/ui/src/card.tsx',
]);
const configs = new Map([
  [
    'apps/web/tsconfig.json',
    '{ // comments are allowed\n "compilerOptions": { "paths": { "@/*": ["./*"] } } }',
  ],
  ['apps/api/tsconfig.json', '{ "compilerOptions": { "baseUrl": "./" } }'],
  [
    'packages/database/package.json',
    '{ "name": "@repo/database", "main": "./src/index.ts" }',
  ],
  [
    'packages/ui/package.json',
    '{ "name": "@repo/ui", "exports": { "./card": "./src/card.tsx" } }',
  ],
]);
const resolver = new ImportResolver(files, configs);

describe('ImportResolver', () => {
  it('resolves relative imports with extensions and index files', () => {
    expect(
      resolver.resolve('apps/api/src/main.ts', './auth/auth.service'),
    ).toBe('apps/api/src/auth/auth.service.ts');
    expect(resolver.resolve('apps/api/src/main.ts', './auth')).toBe(
      'apps/api/src/auth/index.ts',
    );
    expect(
      resolver.resolve('apps/api/src/main.ts', './auth/auth.service.js'),
    ).toBe('apps/api/src/auth/auth.service.ts');
  });

  it('resolves tsconfig paths ("@/…") for files under that tsconfig only', () => {
    expect(
      resolver.resolve('apps/web/app/page.tsx', '@/components/ui/button'),
    ).toBe('apps/web/components/ui/button.tsx');
    expect(
      resolver.resolve('apps/api/src/main.ts', '@/components/ui/button'),
    ).toBeNull();
  });

  it('resolves baseUrl imports', () => {
    expect(
      resolver.resolve('apps/api/src/main.ts', 'src/auth/auth.service'),
    ).toBe('apps/api/src/auth/auth.service.ts');
  });

  it('resolves workspace packages by package.json name', () => {
    expect(resolver.resolve('apps/api/src/main.ts', '@repo/database')).toBe(
      'packages/database/src/index.ts',
    );
    expect(resolver.resolve('apps/web/app/page.tsx', '@repo/ui/card')).toBe(
      'packages/ui/src/card.tsx',
    );
  });

  it('returns null for external packages and paths escaping the repo', () => {
    expect(
      resolver.resolve('apps/api/src/main.ts', '@nestjs/common'),
    ).toBeNull();
    expect(resolver.resolve('a.ts', '../../outside')).toBeNull();
  });
});

it('normalise resolves dot segments', () => {
  expect(normalise('a/b/../c/./d')).toBe('a/c/d');
  expect(normalise('../x')).toBeNull();
});
