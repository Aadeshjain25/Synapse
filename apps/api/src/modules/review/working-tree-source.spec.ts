import { parseUnifiedDiff } from '../mcp/diff';
import { MemorySource, wholeFileDiff } from './testing';
import { WorkingTreeSource } from './working-tree-source';

describe('WorkingTreeSource', () => {
  const scanned = { 'a.ts': 'one\ntwo\nthree', 'b.ts': 'keep' };
  const inner = new MemorySource(scanned, scanned);

  it('builds the new file from the scanned file plus the diff', async () => {
    const files = parseUnifiedDiff(
      wholeFileDiff('a.ts', 'one\ntwo\nthree', 'one\nTWO\nthree') +
        '\n' +
        wholeFileDiff('n.ts', null, 'brand new'),
    );
    const source = new WorkingTreeSource(inner, files);
    expect(await source.readOld('a.ts')).toBe('one\ntwo\nthree');
    expect(await source.readNew('a.ts')).toBe('one\nTWO\nthree');
    expect(await source.readNew('n.ts')).toBe('brand new');
    expect(await source.readNew('b.ts')).toBe('keep');
    expect(source.search).toBeDefined();
  });

  it('returns null when the diff does not apply to the scanned version', async () => {
    const files = parseUnifiedDiff(wholeFileDiff('a.ts', 'x\ny\nz', 'x\nY\nz'));
    expect(
      await new WorkingTreeSource(inner, files).readNew('a.ts'),
    ).toBeNull();
  });
});
