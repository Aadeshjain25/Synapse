import { BudgetedClient, capFromEnv, DailyBudget } from './budget';
import { answerOf, mentionsSynapse, pickFiles, questionOf } from './chat';
import { BudgetExceededError } from './llm';
import {
  findingKey,
  keyOfComment,
  renderAiSection,
  renderInlineComment,
  whatChanged,
} from './pr-comments';
import {
  addedLines,
  commentable,
  fixedFlags,
  toUnifiedDiff,
} from './review-diff';
import {
  globToRegExp,
  ignoreMatcher,
  parseSynapseConfig,
} from './synapse-config';
import { FakeLlm } from './testing';
import { trivialReason, whitespaceOnly } from './trivial';
import type { ReviewFinding } from './types';

const finding = (o: Partial<ReviewFinding> = {}): ReviewFinding => ({
  file: 'src/a.ts',
  line: 3,
  quote: 'return a - b;',
  issue: 'add() subtracts: add(1, 2) returns -1. Callers get wrong totals.',
  severity: 'high',
  origin: 'finder',
  ...o,
});

describe('.synapse.yml', () => {
  it('reads rules, ignore, severity and enabled', () => {
    const { config, errors } = parseSynapseConfig(
      [
        '# team settings',
        'enabled: true',
        'severity: medium   # only medium and up',
        'rules:',
        '  - Every handler checks the workspace id',
        '  - "Never log tokens # really"',
        'ignore: ["docs/**", "*.generated.ts"]',
      ].join('\n'),
    );
    expect(errors).toEqual([]);
    expect(config).toEqual({
      enabled: true,
      severity: 'medium',
      rules: [
        'Every handler checks the workspace id',
        'Never log tokens # really',
      ],
      ignore: ['docs/**', '*.generated.ts'],
    });
  });

  it('reports bad keys and values, keeps the rest', () => {
    const { config, errors } = parseSynapseConfig(
      'severity: urgent\nfoo: 1\nenabled: no\n- stray',
    );
    expect(config.enabled).toBe(false);
    expect(config.severity).toBeNull();
    expect(errors).toHaveLength(3);
  });

  it('defaults when the file is missing', () => {
    expect(parseSynapseConfig(null).config).toEqual({
      enabled: true,
      severity: null,
      rules: [],
      ignore: [],
    });
  });

  it('matches ignore globs', () => {
    const ignored = ignoreMatcher([
      'docs/**',
      '*.generated.ts',
      'vendor/',
      'src/legacy/*.js',
    ]);
    expect(ignored('docs/a/b.md')).toBe(true);
    expect(ignored('src/api/x.generated.ts')).toBe(true);
    expect(ignored('vendor/lib/x.go')).toBe(true);
    expect(ignored('src/legacy/old.js')).toBe(true);
    expect(ignored('src/legacy/deep/old.js')).toBe(false);
    expect(ignored('src/api/x.ts')).toBe(false);
    expect(globToRegExp('**/test/**').test('a/test/b.ts')).toBe(true);
  });
});

describe('trivial PRs', () => {
  it('skips docs, lockfiles and whitespace-only changes', () => {
    expect(trivialReason([{ filename: 'README.md', status: 'modified' }])).toBe(
      'only documentation changed',
    );
    expect(
      trivialReason([{ filename: 'pnpm-lock.yaml', status: 'modified' }]),
    ).toBe('only lockfiles changed');
    const fmt =
      '@@ -1,2 +1,2 @@\n-const a=1;\n-if(a){x()}\n+const a = 1;\n+if (a) { x() }';
    expect(whitespaceOnly(fmt)).toBe(true);
    expect(
      trivialReason([{ filename: 'src/a.ts', status: 'modified', patch: fmt }]),
    ).toBe('only formatting changed');
    expect(
      trivialReason([
        { filename: 'docs/x.md', status: 'modified' },
        { filename: 'yarn.lock', status: 'modified' },
      ]),
    ).toMatch(/only documentation, lockfiles/);
  });

  it('reviews any real code change', () => {
    expect(
      trivialReason([
        { filename: 'README.md', status: 'modified' },
        {
          filename: 'src/a.ts',
          status: 'modified',
          patch: '@@ -1 +1 @@\n-a\n+b',
        },
      ]),
    ).toBeNull();
  });
});

describe('inline comments', () => {
  it('ends with a stable hidden key and adds a short suggestion block', () => {
    const f = finding({ suggestion: 'return a + b;' });
    const body = renderInlineComment(f);
    expect(body).toContain('```suggestion\nreturn a + b;\n```');
    expect(keyOfComment(body)).toBe(findingKey(f));
    // Same finding on another line (code added above it): same key.
    const moved: ReviewFinding = { ...f, line: 40 };
    expect(findingKey(moved)).toBe(findingKey(f));
    expect(findingKey({ ...f, file: 'src/b.ts' })).not.toBe(findingKey(f));
  });

  it('leaves out suggestions longer than 3 lines', () => {
    expect(
      renderInlineComment(finding({ suggestion: 'a\nb\nc\nd' })),
    ).not.toContain('```suggestion');
  });

  it('renders the summary block', () => {
    const md = renderAiSection({
      whatChanged: whatChanged([
        { filename: 'apps/api/x.ts', additions: 10, deletions: 2 },
        { filename: 'README.md', additions: 1, deletions: 0 },
      ]),
      findings: [finding()],
      newCount: 1,
      fixedCount: 2,
    });
    expect(md).toContain('2 files (+11 −2), mostly in `apps/api`');
    expect(md).toContain('1 issue to look at; 2 fixed since the last review');
    expect(md).toContain('`src/a.ts:3`');
    expect(
      renderAiSection({
        whatChanged: 'x',
        findings: [],
        newCount: 0,
        fixedCount: 0,
        skipped: 'only lockfiles changed',
      }),
    ).toContain('AI review skipped: only lockfiles changed.');
  });
});

describe('review diff helpers', () => {
  const files = [
    {
      filename: 'src/a.ts',
      status: 'modified',
      patch: '@@ -1,3 +1,4 @@\n a\n-b\n+B\n+C\n d',
    },
    { filename: 'src/new.ts', status: 'added', patch: '@@ -0,0 +1,1 @@\n+x' },
    {
      filename: 'src/gone.ts',
      status: 'removed',
      patch: '@@ -1,1 +0,0 @@\n-x',
    },
  ];

  it('builds a unified diff with /dev/null for added and removed files', () => {
    const diff = toUnifiedDiff(files);
    expect(diff).toContain('--- /dev/null\n+++ b/src/new.ts');
    expect(diff).toContain('--- a/src/gone.ts\n+++ /dev/null');
  });

  it('knows the added lines and the commentable ranges', () => {
    expect([...addedLines(files).get('src/a.ts')!]).toEqual([2, 3]);
    const can = commentable(files);
    expect(can('src/a.ts', 4)).toBe(true);
    expect(can('src/a.ts', 9)).toBe(false);
    expect(can('src/gone.ts', 1)).toBe(false);
  });

  it('treats an earlier finding as fixed only when its line was touched and it is no longer raised', () => {
    const open = [
      { key: 'k1', path: 'src/a.ts', line: 3 },
      { key: 'k2', path: 'src/a.ts', line: 50 },
      { key: 'k3', path: 'src/a.ts', line: 2 },
      { key: 'k4', path: 'src/gone.ts', line: 1 },
    ];
    const fixed = fixedFlags(
      open,
      new Set(['k3']),
      new Map([['src/a.ts', new Set([2])]]),
      new Set(['src/gone.ts']),
    );
    expect(fixed.map((f) => f.key)).toEqual(['k1', 'k4']);
  });
});

describe('daily budget', () => {
  it('refuses calls once the cap is spent, and resets the next day', async () => {
    let now = new Date('2026-12-02T10:00:00Z');
    const budget = new DailyBudget(1, () => now);
    const llm = new BudgetedClient(new FakeLlm(() => []), budget, {
      REVIEW_USD_INR: '100',
    });
    // 1000 in + 100 out on 3.5 Flash-Lite at $0.30/$2.50 per M, ₹100/$ = ₹0.055 per call.
    for (let i = 0; i < 18; i++)
      await llm.complete('gemini-3.5-flash-lite', 'p');
    expect(budget.spent).toBeCloseTo(0.99, 2);
    await llm.complete('gemini-3.5-flash-lite', 'p');
    await expect(
      llm.complete('gemini-3.5-flash-lite', 'p'),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    now = new Date('2026-12-03T00:00:01Z');
    await expect(
      llm.complete('gemini-3.5-flash-lite', 'p'),
    ).resolves.toBeDefined();
  });

  it('reads REVIEW_DAILY_CAP_INR (default 500)', () => {
    expect(capFromEnv({})).toBe(500);
    expect(capFromEnv({ REVIEW_DAILY_CAP_INR: '120' })).toBe(120);
  });
});

describe('@synapse chat helpers', () => {
  it('detects the mention, not emails or other handles', () => {
    expect(mentionsSynapse('@synapse why is this null?')).toBe(true);
    expect(mentionsSynapse('hey @Synapse, look')).toBe(true);
    expect(mentionsSynapse('mail me at x@synapse.dev')).toBe(false);
    expect(mentionsSynapse('@synapsebot hi')).toBe(false);
    expect(questionOf('> quoted @synapse\n@synapse is `save` safe?')).toBe(
      'is `save` safe?',
    );
  });

  it('picks the thread file, then mentioned files, then the biggest changes', () => {
    const changed = [
      { filename: 'src/a.ts', changes: 5 },
      { filename: 'src/big.ts', changes: 90 },
      { filename: 'src/billing/charge.ts', changes: 1 },
    ];
    expect(pickFiles('what does charge.ts do?', changed, 'src/a.ts')).toEqual([
      'src/a.ts',
      'src/billing/charge.ts',
      'src/big.ts',
    ]);
  });

  it('never echoes the mention back', () => {
    expect(answerOf({ answer: 'Ask @synapse again' })).toBe(
      'Ask Synapse again',
    );
    expect(answerOf({})).toBeNull();
  });
});
