import { parseUnifiedDiff } from '../mcp/diff';
import { buildFileInput } from './context';
import {
  isBugFix,
  newLineFor,
  pastFixFindings,
  recentFixNote,
} from './past-fix-memory';
import { MemorySource, wholeFileDiff } from './testing';

const oldText = [
  'function charge(order) {',
  '  if (order.total <= 0) return;',
  '  if (order.paid) return;',
  '  gateway.charge(order.total);',
  '}',
].join('\n');
const newText = [
  'function charge(order) {',
  '  if (order.total <= 0) return;',
  '  gateway.charge(order.total);',
  '}',
].join('\n');

async function setup(
  blame: Record<number, { sha: string; title: string; pr?: number }>,
  history = [] as { sha: string; title: string; pr?: number; at?: Date }[],
) {
  const source = new MemorySource(
    { 'src/pay.ts': oldText },
    { 'src/pay.ts': newText },
    { 'src/pay.ts': blame },
    { 'src/pay.ts': history },
  );
  const [diff] = parseUnifiedDiff(
    wholeFileDiff('src/pay.ts', oldText, newText),
  );
  const input = await buildFileInput(source, diff, {
    enabled: false,
    tokenBudget: 0,
  });
  return { source, input };
}

describe('pastFixFindings', () => {
  it('says which fix the PR removes', async () => {
    const { source, input } = await setup({
      3: {
        sha: 'a'.repeat(40),
        title: 'Fix double charge on retry (#412)',
        pr: 412,
      },
    });
    const [f] = await pastFixFindings(source, input);
    expect(f).toMatchObject({
      origin: 'past-fix',
      file: 'src/pay.ts',
      line: 3,
    });
    expect(f.issue).toContain('#412');
    expect(f.issue).toContain('Fix double charge on retry');
  });

  it('ignores lines written by ordinary (non-fix) commits', async () => {
    const { source, input } = await setup({
      3: { sha: 'b'.repeat(40), title: 'Add order flow' },
    });
    expect(await pastFixFindings(source, input)).toEqual([]);
  });
});

describe('recentFixNote', () => {
  it('counts fixes in the 6 months before the newest commit', async () => {
    const at = (d: string) => new Date(d);
    const { source, input } = await setup({}, [
      { sha: '1', title: 'feat: new flow', at: at('2025-06-01') },
      { sha: '2', title: 'fix: rounding (#9)', pr: 9, at: at('2025-05-01') },
      { sha: '3', title: 'fix crash on empty cart', at: at('2025-03-01') },
      { sha: '4', title: 'fix: ancient bug', at: at('2023-01-01') },
    ]);
    const note = await recentFixNote(source, input);
    expect(note).toContain('needed 2 bug fixes');
    expect(note).toContain('(#9)');
  });
});

describe('newLineFor', () => {
  it('maps a removed old line to the new line at the same spot', () => {
    const patch = '@@ -1,4 +1,3 @@\n a\n-b\n c\n d';
    expect(newLineFor(patch, 2)).toBe(2);
  });
});

describe('isBugFix', () => {
  it('ignores dependency, release and merge commits that mention fixes', () => {
    expect(isBugFix('Fix double charge on retry (#412)')).toBe(true);
    expect(
      isBugFix('chore(deps): 35 updates from Dependabot, with fixes'),
    ).toBe(false);
    expect(isBugFix('Bump lodash to fix CVE')).toBe(false);
    expect(isBugFix('Merge pull request #9 from x/fix-crash')).toBe(false);
  });
});
