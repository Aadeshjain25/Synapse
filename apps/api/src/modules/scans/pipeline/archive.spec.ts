import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { create } from 'tar';

import {
  DEFAULT_LIMITS,
  countLoc,
  extractArchive,
  normalisePath,
} from './archive';
import { ScanError } from './scan-context';

/** Builds a GitHub-style tarball: everything under "acme-repo-abc123/". */
function tarball(files: Record<string, string | Buffer>): Readable {
  const root = mkdtempSync(join(tmpdir(), 'synapse-archive-'));
  const top = 'acme-repo-abc123';
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, top, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  const out = new PassThrough();
  create({ gzip: true, cwd: root }, [top])
    .on('end', () => rmSync(root, { recursive: true, force: true }))
    .pipe(out);
  return out;
}

describe('extractArchive', () => {
  it('keeps source files, strips the wrapper folder and skips dependencies/builds', async () => {
    const result = await extractArchive(
      tarball({
        'src/index.ts': 'export const a = 1;\n\nexport const b = 2;\n',
        'src/app.tsx': 'export default function App() {}\n',
        'README.md': '# hi',
        'node_modules/lib/index.js': 'module.exports = 1',
        'dist/index.js': 'compiled',
        'public/app.min.js': 'minified',
        'tsconfig.json': '{ "compilerOptions": {} }',
        'packages/ui/package.json': '{ "name": "@acme/ui" }',
      }),
    );

    expect(result.files.map((f) => f.path).sort()).toEqual([
      'src/app.tsx',
      'src/index.ts',
    ]);
    const index = result.files.find((f) => f.path === 'src/index.ts');
    expect(index).toMatchObject({ language: 'typescript', loc: 2 });
    expect(index?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect([...result.configs.keys()].sort()).toEqual([
      'packages/ui/package.json',
      'tsconfig.json',
    ]);
  });

  it('skips files over the per-file limit and counts them', async () => {
    const result = await extractArchive(
      tarball({ 'big.ts': 'x'.repeat(2_000), 'small.ts': 'const a = 1' }),
      { ...DEFAULT_LIMITS, maxFileBytes: 1_000 },
    );
    expect(result.files.map((f) => f.path)).toEqual(['small.ts']);
    expect(result.skippedLarge).toBe(1);
  });

  it('skips binary files that happen to have a code extension', async () => {
    const result = await extractArchive(
      tarball({ 'weird.js': Buffer.from([0x61, 0x00, 0x62]), 'ok.js': 'a' }),
    );
    expect(result.files.map((f) => f.path)).toEqual(['ok.js']);
  });

  it('fails with a readable error when the repo has too many files', async () => {
    await expect(
      extractArchive(tarball({ 'a.ts': 'a', 'b.ts': 'b', 'c.ts': 'c' }), {
        ...DEFAULT_LIMITS,
        maxFiles: 2,
      }),
    ).rejects.toBeInstanceOf(ScanError);
  });

  it('fails when total source size is over the limit', async () => {
    await expect(
      extractArchive(
        tarball({ 'a.ts': 'a'.repeat(600), 'b.ts': 'b'.repeat(600) }),
        {
          ...DEFAULT_LIMITS,
          maxTotalBytes: 1_000,
        },
      ),
    ).rejects.toThrow(/private-beta limit/);
  });
});

describe('normalisePath', () => {
  it('strips the archive wrapper folder', () => {
    expect(normalisePath('acme-repo-1a2b/src/a.ts')).toBe('src/a.ts');
  });
  it('rejects traversal and the wrapper itself', () => {
    expect(normalisePath('acme-repo-1a2b/../../etc/passwd')).toBeNull();
    expect(normalisePath('acme-repo-1a2b/')).toBeNull();
    expect(normalisePath('/etc/passwd')).toBeNull();
  });
});

it('countLoc ignores blank lines', () => {
  expect(countLoc('a\n\n  \nb\n')).toBe(2);
});
