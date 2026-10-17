import { applyHunks, parseUnifiedDiff } from './diff';

const base = ['a', 'b', 'c', '', 'd', 'e'];

const diff = [
  'diff --git a/src/x.ts b/src/x.ts',
  'index 111..222 100644',
  '--- a/src/x.ts',
  '+++ b/src/x.ts',
  '@@ -1,3 +1,3 @@',
  ' a',
  '-b',
  '+B',
  ' c',
  '@@ -5,2 +5,3 @@',
  ' d',
  '+d2',
  ' e',
  'diff --git a/src/new.ts b/src/new.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/new.ts',
  '@@ -0,0 +1,2 @@',
  '+export const x = 1;',
  '+export const y = 2;',
  '\\ No newline at end of file',
  'diff --git a/src/old.ts b/src/old.ts',
  'deleted file mode 100644',
  '--- a/src/old.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-gone',
  'diff --git a/src/a.ts b/src/b.ts',
  'similarity index 100%',
  'rename from src/a.ts',
  'rename to src/b.ts',
  '',
].join('\r\n');

describe('parseUnifiedDiff', () => {
  const files = parseUnifiedDiff(diff);

  it('reads files, statuses and changed lines (CRLF tolerated)', () => {
    expect(files.map((f) => [f.oldPath, f.newPath, f.status])).toEqual([
      ['src/x.ts', 'src/x.ts', 'modified'],
      [null, 'src/new.ts', 'added'],
      ['src/old.ts', null, 'removed'],
      ['src/a.ts', 'src/b.ts', 'renamed'],
    ]);
    expect(files[0].removed).toEqual([{ line: 2, text: 'b' }]);
    expect(files[0].added).toEqual([
      { line: 2, text: 'B' },
      { line: 6, text: 'd2' },
    ]);
    expect(files[1].added.map((a) => a.text)).toEqual([
      'export const x = 1;',
      'export const y = 2;',
    ]);
    expect(files[2].removed).toEqual([{ line: 1, text: 'gone' }]);
  });

  it('applies hunks to the scanned version', () => {
    expect(applyHunks(base, files[0].patch)).toEqual([
      'a',
      'B',
      'c',
      '',
      'd',
      'd2',
      'e',
    ]);
  });

  it('returns null when the diff was made against another version', () => {
    expect(
      applyHunks(['a', 'X', 'c', '', 'd', 'e'], files[0].patch),
    ).toBeNull();
  });

  it('handles pure insertions ("-2,0")', () => {
    expect(
      applyHunks(['a', 'b'], ['@@ -1,0 +2,1 @@', '+inserted'].join('\n')),
    ).toEqual(['a', 'inserted', 'b']);
  });
});
