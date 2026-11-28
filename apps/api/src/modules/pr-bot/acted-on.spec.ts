import { actedOnRates, raisedFlags, settle } from './acted-on';
import type { ImpactGroup } from './pr-analysis';

const breaks: ImpactGroup = {
  target: 'createOrder',
  targetPath: 'src/orders.ts',
  removed: false,
  callers: [{ path: 'src/retry.ts', line: 41, caller: 'retry' }],
  signature: {
    changed: true,
    checked: 1,
    broken: [
      {
        path: 'src/retry.ts',
        line: 41,
        problem: 'passes 2 arguments, now takes 3',
      },
    ],
  },
};

describe('raisedFlags', () => {
  it('turns what the comment shows into flags with stable keys', () => {
    const flags = raisedFlags({
      impact: [
        breaks,
        { ...breaks, target: 'old', removed: true, signature: undefined },
      ],
      hotspots: [{ path: 'src/orders.ts', fixes: 2, reverts: 0 }],
      flags: [
        {
          kind: 'n_plus_one',
          path: 'src/sync.ts',
          line: 8,
          message: '`fetch()` runs once per item inside a loop (sync.ts:8)',
        },
      ],
    });
    expect(flags.map((f) => f.key)).toEqual([
      'broken_call:src/retry.ts#createOrder',
      'removed_used:src/orders.ts#old',
      'fixed_before:src/orders.ts',
      'n_plus_one:src/sync.ts:`fetch()` runs once per item inside a loop (sync.ts:#)',
    ]);
  });

  it('keeps the same key when only line numbers move', () => {
    const at = (line: number) =>
      raisedFlags({
        impact: [],
        hotspots: [],
        flags: [
          {
            kind: 'duplicate',
            path: 'a.ts',
            line,
            message: `dup (a.ts:${line})`,
          },
        ],
      })[0].key;
    expect(at(3)).toBe(at(30));
  });
});

describe('settle', () => {
  const open = [
    {
      key: 'broken_call:src/retry.ts#createOrder',
      kind: 'broken_call',
      path: 'src/retry.ts',
    },
    {
      key: 'fixed_before:src/orders.ts',
      kind: 'fixed_before',
      path: 'src/orders.ts',
    },
  ];

  it('a fixable flag the bot stopped raising was acted on', () => {
    expect(settle(open, [], new Set(['src/retry.ts']))).toEqual([
      { key: 'broken_call:src/retry.ts#createOrder', reason: 'gone' },
    ]);
  });

  it('a look-again flag counts when a later push changed that file', () => {
    const still = raisedFlags({
      impact: [breaks],
      hotspots: [{ path: 'src/orders.ts', fixes: 2, reverts: 0 }],
      flags: [],
    });
    expect(settle(open, still, new Set(['src/orders.ts']))).toEqual([
      { key: 'fixed_before:src/orders.ts', reason: 'touched' },
    ]);
  });

  it('nothing settles on a push that changed no files', () => {
    expect(settle(open, [], new Set())).toEqual([]);
  });

  it('without a compare, only flags the bot stopped raising settle', () => {
    expect(settle(open, [], null)).toEqual([
      { key: 'broken_call:src/retry.ts#createOrder', reason: 'gone' },
    ]);
  });
});

describe('actedOnRates', () => {
  it('rates acted against settled flags only, busiest kind first', () => {
    expect(
      actedOnRates([
        { kind: 'fixed_before', outcome: 'ACTED', count: 3 },
        { kind: 'fixed_before', outcome: 'IGNORED', count: 9 },
        { kind: 'fixed_before', outcome: 'OPEN', count: 4 },
        { kind: 'broken_call', outcome: 'OPEN', count: 2 },
      ]),
    ).toEqual([
      {
        kind: 'fixed_before',
        raised: 16,
        acted: 3,
        ignored: 9,
        open: 4,
        actedRate: 0.25,
      },
      {
        kind: 'broken_call',
        raised: 2,
        acted: 0,
        ignored: 0,
        open: 2,
        actedRate: null,
      },
    ]);
  });
});
