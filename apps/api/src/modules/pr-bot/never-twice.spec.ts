import {
  addedSet,
  checkablePath,
  enoughRemoved,
  fileWarnings,
  isRealFix,
  issueOf,
  meaningfulRemoved,
  neverTwiceEnabled,
  neverTwiceMaxAgeDays,
  patchLines,
  rankWarnings,
  renderNeverTwice,
  type FixCommit,
} from './never-twice';

const NOW = new Date('2026-12-01T00:00:00Z');
const OPTS = { maxAgeDays: 730, maxWarnings: 3, now: NOW };

const fix: FixCommit = {
  sha: 'a'.repeat(40),
  title: 'Fix double charge on webhook retry (#412)',
  body: 'Fixes #398',
  pr: 412,
  at: new Date('2025-03-10T00:00:00Z'),
};

const patch = [
  '@@ -10,5 +10,4 @@ export async function charge(event) {',
  '   const order = await load(event.orderId);',
  '-  if (await isProcessed(event.id)) return;',
  '   await gateway.charge(order.total);',
  '   await markProcessed(event.id);',
  ' }',
].join('\n');

describe('never twice', () => {
  it('reads removed old-side lines and added lines from a patch', () => {
    expect(patchLines(patch)).toEqual({
      removed: [
        { line: 11, text: '  if (await isProcessed(event.id)) return;' },
      ],
      added: [],
    });
  });

  it('warns when a PR removes a guard a real fix added', () => {
    const [w] = fileWarnings(
      'src/pay.ts',
      patch,
      new Map([[11, fix]]),
      new Set(),
      OPTS,
    );
    expect(w).toMatchObject({ path: 'src/pay.ts', issue: 398 });
    expect(w.removed).toHaveLength(1);
  });

  it('ignores lines from commits that are not bug fixes', () => {
    const feature = { ...fix, title: 'Add webhook retries', body: '' };
    expect(
      fileWarnings(
        'src/pay.ts',
        patch,
        new Map([[11, feature]]),
        new Set(),
        OPTS,
      ),
    ).toEqual([]);
  });

  it('ignores formatting, refactor and housekeeping "fixes"', () => {
    expect(isRealFix({ ...fix, title: 'fix: formatting in pay.ts' })).toBe(
      false,
    );
    expect(isRealFix({ ...fix, title: 'Fix lint after refactor' })).toBe(false);
    expect(isRealFix({ ...fix, title: 'chore(deps): bump fix-esm' })).toBe(
      false,
    );
    expect(isRealFix(fix)).toBe(true);
  });

  it('ignores logic the PR re-adds elsewhere (moved, not removed)', () => {
    const added = addedSet([
      '@@ -0,0 +1 @@\n+if (await isProcessed(event.id)) return;',
    ]);
    expect(
      fileWarnings('src/pay.ts', patch, new Map([[11, fix]]), added, OPTS),
    ).toEqual([]);
  });

  it('ignores fixes older than the cutoff', () => {
    const old = { ...fix, at: new Date('2020-01-01T00:00:00Z') };
    expect(
      fileWarnings('src/pay.ts', patch, new Map([[11, old]]), new Set(), OPTS),
    ).toEqual([]);
  });

  it('needs 2+ lines unless the one line is a guard', () => {
    expect(enoughRemoved([{ line: 1, text: 'total = a + b' }])).toBe(false);
    expect(
      enoughRemoved([
        { line: 1, text: 'total = a + b' },
        { line: 2, text: 'log(total)' },
      ]),
    ).toBe(true);
    expect(enoughRemoved([{ line: 1, text: 'if (!user) throw e;' }])).toBe(
      true,
    );
  });

  it('skips trivial lines', () => {
    expect(
      meaningfulRemoved(
        [
          { line: 1, text: '  }' },
          { line: 2, text: "import x from 'y';" },
          { line: 3, text: '// note' },
          { line: 4, text: 'if (a) return;' },
        ],
        new Set(),
      ).map((r) => r.line),
    ).toEqual([4]);
  });

  it('only checks real source files', () => {
    expect(checkablePath('src/pay.ts')).toBe(true);
    expect(checkablePath('src/pay.spec.ts')).toBe(false);
    expect(checkablePath('package-lock.json')).toBe(false);
    expect(checkablePath('dist/app.js')).toBe(false);
    expect(checkablePath('README.md')).toBe(false);
  });

  it('reads the issue a fix closed', () => {
    expect(issueOf(fix)).toBe(398);
    expect(issueOf({ ...fix, body: 'Closes acme/api#12' })).toBe(12);
    expect(issueOf({ ...fix, body: '', title: 'Fix crash' })).toBeNull();
  });

  it('ranks by lines removed and caps the count', () => {
    const w = (n: number) => ({
      path: `f${n}.ts`,
      line: 1,
      removed: Array.from({ length: n }, (_, i) => ({ line: i, text: 'x()' })),
      fix,
      issue: null,
    });
    expect(
      rankWarnings([w(1), w(3), w(2), w(4)], 3).map((x) => x.path),
    ).toEqual(['f4.ts', 'f3.ts', 'f2.ts']);
  });

  it('renders the PR comment section with links', () => {
    const [w] = fileWarnings(
      'src/pay.ts',
      patch,
      new Map([[11, fix]]),
      new Set(),
      OPTS,
    );
    const text = renderNeverTwice([w], 'https://github.com/acme/api');
    expect(text).toContain('Never Twice');
    expect(text).toContain('[#412](https://github.com/acme/api/pull/412)');
    expect(text).toContain('[#398](https://github.com/acme/api/issues/398)');
    expect(text).toContain('if (await isProcessed(event.id)) return;');
    expect(renderNeverTwice([], 'x')).toBe('');
  });

  it('is off by default and reads its settings from env', () => {
    expect(neverTwiceEnabled({})).toBe(false);
    expect(neverTwiceEnabled({ NEVER_TWICE: '1' })).toBe(true);
    expect(neverTwiceEnabled({ NEVER_TWICE: '0' })).toBe(false);
    expect(neverTwiceMaxAgeDays({})).toBe(730);
    expect(neverTwiceMaxAgeDays({ NEVER_TWICE_MAX_AGE_DAYS: '365' })).toBe(365);
  });
});
