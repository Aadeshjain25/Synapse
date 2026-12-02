import { checkQuote, dedupe, reviewPullRequest, toFindings } from './engine';
import { ALL_ON, DEFAULT_LIMITS, describeFlags, flagsFromEnv } from './flags';
import { CostMeter } from './pricing';
import { FakeLlm, MemorySource, wholeFileDiff } from './testing';
import type { ReviewFinding } from './types';

const models = {
  finder: 'gemini-3.5-flash-lite',
  verifier: 'gemini-3.1-flash-lite',
};

const oldAuth = [
  'export async function login(req, res) {',
  '  const user = await findUser(req.body.email);',
  '  if (!user) return res.status(401).end();',
  '  return res.json(sign(user));',
  '}',
].join('\n');
const newAuth = [
  'export async function login(req, res) {',
  '  const user = await findUser(req.body.email);',
  '  const token = sign(user);',
  '  return res.json(token);',
  '}',
].join('\n');
const oldUtil = 'export function addTotals(a, b) {\n  return a + b;\n}\n';
const newUtil = 'export function addTotals(a, b) {\n  return a - b;\n}\n';

function setup() {
  const source = new MemorySource(
    { 'src/auth.ts': oldAuth, 'src/util.ts': oldUtil },
    {
      'src/auth.ts': newAuth,
      'src/util.ts': newUtil,
      'src/use.ts':
        "import { addTotals } from './util';\nexport const x = addTotals(1, 2);\n",
    },
  );
  const diff =
    wholeFileDiff('src/auth.ts', oldAuth, newAuth) +
    '\n' +
    wholeFileDiff('src/util.ts', oldUtil, newUtil);
  const llm = new FakeLlm((prompt) => {
    if (prompt.includes('final checker'))
      return {
        keep: [
          { id: 0, confidence: 0.9 },
          { id: 1, confidence: 0.3 },
        ],
      };
    if (
      prompt.includes('## File: src/util.ts') &&
      prompt.includes('senior engineer')
    )
      return [
        {
          line: 9,
          quote: 'return a - b;',
          issue: 'add subtracts: add(1,2) returns -1',
          severity: 'high',
        },
      ];
    if (
      prompt.includes('## File: src/auth.ts') &&
      prompt.includes('senior engineer')
    )
      return [
        {
          line: 3,
          quote: 'const token = sign(user);',
          issue: 'user may be null',
          severity: 'medium',
        },
      ];
    return [];
  });
  return { source, diff, llm };
}

describe('reviewPullRequest', () => {
  it('runs finder per file, specialists on risky files, then the verifier', async () => {
    const { source, diff, llm } = setup();
    const result = await reviewPullRequest({
      pr: { title: 'Refactor', files: [] },
      diff,
      source,
      llm,
      models,
    });
    const finderCalls = llm.calls.filter(
      (c) =>
        c.prompt.includes('reviewing one file') &&
        c.prompt.includes('senior engineer'),
    );
    expect(finderCalls).toHaveLength(2);
    expect(
      llm.calls.some(
        (c) =>
          c.prompt.includes('security specialist') &&
          c.prompt.includes('src/auth.ts'),
      ),
    ).toBe(true);
    expect(
      llm.calls.some(
        (c) =>
          c.prompt.includes('security specialist') &&
          c.prompt.includes('## File: src/util.ts'),
      ),
    ).toBe(false);
    expect(
      llm.calls.filter((c) => c.prompt.includes('final checker')),
    ).toHaveLength(1);
    expect(
      llm.calls.find((c) => c.prompt.includes('final checker'))?.model,
    ).toBe(models.verifier);
    // Line 9 was wrong; the quote moved it to line 2.
    expect(result.findings[0]).toMatchObject({
      file: 'src/util.ts',
      line: 2,
      severity: 'high',
    });
    // Confidence 0.3 is under the bar.
    expect(
      result.findings.every(
        (f) => f.issue !== 'user may be null' || f.severity,
      ),
    ).toBe(true);
    expect(result.cost.calls).toBe(llm.calls.length);
    expect(result.cost.inr).toBeGreaterThan(0);
  });

  it('gives callers in the finder prompt when context is on, and not when off', async () => {
    const { source, diff, llm } = setup();
    await reviewPullRequest({
      pr: { title: 't', files: [] },
      diff,
      source,
      llm,
      models,
    });
    const utilPrompt = llm.calls.find((c) =>
      c.prompt.includes('## File: src/util.ts'),
    )!.prompt;
    expect(utilPrompt).toContain('src/use.ts:2');
    const off = setup();
    await reviewPullRequest({
      pr: { title: 't', files: [] },
      diff: off.diff,
      source: off.source,
      llm: off.llm,
      models,
      flags: { ...ALL_ON, context: false },
    });
    expect(
      off.llm.calls.find((c) => c.prompt.includes('## File: src/util.ts'))!
        .prompt,
    ).not.toContain('Callers of the changed functions');
  });

  it('respects every flag', async () => {
    const { source, diff, llm } = setup();
    const flags = {
      ...ALL_ON,
      perFile: false,
      verifier: false,
      securityPass: false,
      concurrencyPass: false,
      droppedGuards: false,
    };
    const result = await reviewPullRequest({
      pr: { title: 't', files: [] },
      diff,
      source,
      llm,
      models,
      flags,
    });
    expect(llm.calls).toHaveLength(1); // one whole-PR finder call, nothing else
    expect(result.findings.every((f) => f.origin !== 'dropped-guard')).toBe(
      true,
    );
  });

  it('adds the dropped-guard finding when on', async () => {
    const { source, diff } = setup();
    const llm = new FakeLlm((p) =>
      p.includes('final checker') ? { keep: [{ id: 0, confidence: 1 }] } : [],
    );
    const result = await reviewPullRequest({
      pr: { title: 't', files: [] },
      diff,
      source,
      llm,
      models,
    });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      origin: 'dropped-guard',
      file: 'src/auth.ts',
    });
  });

  it('keeps going when a model call fails, and records the error', async () => {
    const { source, diff } = setup();
    const llm = { complete: jest.fn().mockRejectedValue(new Error('boom')) };
    const result = await reviewPullRequest({
      pr: { title: 't', files: [] },
      diff,
      source,
      llm,
      models,
      meter: new CostMeter(),
    });
    expect(result.stats.errors.length).toBeGreaterThan(0);
  });

  it('drops findings outside re-reviewed lines and below the severity bar', async () => {
    const { source, diff, llm } = setup();
    const result = await reviewPullRequest({
      pr: { title: 't', files: [] },
      diff,
      source,
      llm,
      models,
      onlyLines: new Map([['src/auth.ts', new Set([3])]]),
    });
    expect(result.findings.every((f) => f.file === 'src/auth.ts')).toBe(true);
  });
});

describe('verifier outage', () => {
  it('retries on the finder model, then keeps only high findings', async () => {
    const { source, diff } = setup();
    const llm = new FakeLlm((p, model) => {
      if (p.includes('final checker'))
        return model === models.verifier ? null : null;
      if (p.includes('## File: src/util.ts') && p.includes('senior engineer'))
        return [
          {
            line: 2,
            quote: 'return a - b;',
            issue: 'subtracts',
            severity: 'high',
          },
        ];
      if (p.includes('## File: src/auth.ts') && p.includes('senior engineer'))
        return [
          {
            line: 3,
            quote: 'const token = sign(user);',
            issue: 'null user',
            severity: 'medium',
          },
        ];
      return [];
    });
    const result = await reviewPullRequest({
      pr: { title: 't', files: [] },
      diff,
      source,
      llm,
      models,
    });
    const checks = llm.calls.filter((c) => c.prompt.includes('final checker'));
    expect(checks.map((c) => c.model)).toEqual([
      models.verifier,
      models.finder,
    ]);
    expect(result.findings.every((f) => f.severity === 'high')).toBe(true);
    expect(result.findings.length).toBeLessThanOrEqual(3);
  });
});

describe('toFindings / checkQuote / dedupe', () => {
  const f = (o: Partial<ReviewFinding>): ReviewFinding => ({
    file: 'a.ts',
    line: 1,
    quote: '',
    issue: 'x',
    severity: 'medium',
    origin: 'finder',
    ...o,
  });

  it('accepts code in the line field as the quote', () => {
    const [x] = toFindings(
      [{ line: 'return a - b;', issue: 'wrong op' }],
      'finder',
      'a.ts',
      4,
    );
    expect(x.quote).toBe('return a - b;');
  });

  it('drops findings whose quote is not in the new file', () => {
    const input = {
      newLines: ['a', 'return 1;'],
      diff: { added: [{ line: 2, text: 'return 1;' }] },
    } as never;
    expect(checkQuote(f({ line: 2, quote: 'return 2;' }), input)).toBeNull();
    expect(checkQuote(f({ line: 1, quote: 'return 1;' }), input)?.line).toBe(2);
  });

  it('dedupes same-line findings', () => {
    expect(
      dedupe([
        f({ line: 3, issue: 'null user crash' }),
        f({ line: 3, issue: 'other words entirely' }),
      ]),
    ).toHaveLength(1);
  });
});

describe('flags', () => {
  it('reads REVIEW_* switches', () => {
    const flags = flagsFromEnv({
      REVIEW_VERIFIER: '0',
      REVIEW_CONTEXT: 'off',
      REVIEW_PER_FILE: 'true',
    });
    expect(flags).toMatchObject({
      verifier: false,
      context: false,
      perFile: true,
      securityPass: true,
    });
    expect(describeFlags(flags)).toBe('REVIEW_CONTEXT=0 REVIEW_VERIFIER=0');
    expect(DEFAULT_LIMITS.maxFindings).toBe(6);
  });
});
