import { parseUnifiedDiff } from '../mcp/diff';
import {
  buildFileInput,
  calledNames,
  referencedTypes,
  renderDiff,
} from './context';
import { MemorySource, wholeFileDiff } from './testing';

describe('renderDiff', () => {
  it('numbers added and context lines with new-file numbers', () => {
    const view = renderDiff('@@ -1,2 +1,2 @@ fn\n a\n-b\n+c');
    expect(view.split('\n')).toEqual([
      '@@ fn',
      '    1   a',
      '      - b',
      '    2 + c',
    ]);
  });
});

describe('referencedTypes', () => {
  it('ranks base classes first and skips builtins and local names', () => {
    const names = referencedTypes(
      [
        'class Handler(StatefulDetectorHandler[Update]):',
        '  x: Optional[Detector] = None',
        '  y = new PaymentClient(cfg)',
        'class Local extends String {}',
      ],
      new Set(['Local']),
    );
    expect(names[0]).toBe('StatefulDetectorHandler');
    expect(names).toEqual(
      expect.arrayContaining(['PaymentClient', 'Detector']),
    );
    expect(names).not.toContain('Optional');
    expect(names).not.toContain('String');
  });
});

describe('calledNames', () => {
  it('lists calls, most used first, without keywords', () => {
    expect(calledNames(['if (check(a)) save(a); save(b);'], new Set())).toEqual(
      ['save', 'check'],
    );
  });
});

describe('buildFileInput', () => {
  const oldText =
    'class Base:\n    def run(self):\n        raise NotImplementedError\n';
  const child = 'from base import Base\n\nclass Child(Base):\n    pass\n';

  it('adds the outline of a base class from another file', async () => {
    const source = new MemorySource(
      { 'base.py': oldText, 'child.py': 'x = 1\n' },
      { 'base.py': oldText, 'child.py': child },
    );
    const [diff] = parseUnifiedDiff(
      wholeFileDiff('child.py', 'x = 1\n', child),
    );
    const input = await buildFileInput(source, diff, {
      enabled: true,
      tokenBudget: 30_000,
    });
    expect(input.context).toContain('Types the changed code uses');
    expect(input.context).toContain('base.py:1  class Base:');
    expect(input.context).toContain('def run(self):');
  });

  it('never crashes on languages it cannot parse', async () => {
    const source = new MemorySource({ 'x.zig': 'a' }, { 'x.zig': 'b(' });
    const [diff] = parseUnifiedDiff(wholeFileDiff('x.zig', 'a', 'b('));
    await expect(
      buildFileInput(source, diff, { enabled: true, tokenBudget: 1000 }),
    ).resolves.toMatchObject({ path: 'x.zig' });
  });
});
