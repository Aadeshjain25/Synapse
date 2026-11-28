import type { ImpactGroup } from './pr-analysis';
import { renderXray } from './xray';

const group = (over: Partial<ImpactGroup>): ImpactGroup => ({
  target: 'createOrder',
  targetPath: 'src/orders/orders.ts',
  removed: false,
  callers: [
    { path: 'src/checkout/retry.ts', line: 41, caller: 'retry' },
    { path: 'src/admin/refund.ts', line: 12, caller: 'refund' },
  ],
  ...over,
});

describe('renderXray', () => {
  it('draws nothing when a function body changed but nothing breaks', () => {
    expect(renderXray({ impact: [group({})], hotspots: [] })).toBeNull();
    expect(
      renderXray({
        impact: [
          group({ signature: { changed: false, broken: [], checked: 0 } }),
        ],
        hotspots: [],
      }),
    ).toBeNull();
  });

  it('draws a red box per call the new signature breaks, and folds the rest into green', () => {
    const x = renderXray({
      impact: [
        group({
          updatedFiles: 2,
          signature: {
            changed: true,
            checked: 2,
            broken: [
              {
                path: 'src/checkout/retry.ts',
                line: 41,
                problem: 'passes 2 arguments, now takes 3',
              },
            ],
          },
        }),
      ],
      hotspots: [],
    })!;
    expect(x.startsWith('```mermaid\nflowchart LR')).toBe(true);
    expect(x).toContain('createOrder<br/>orders.ts · signature changed');
    expect(x).toContain(
      't0b0["retry.ts:41<br/>passes 2 arguments, now takes 3"]:::broken',
    );
    expect(x).toContain(
      '1 call outside the PR still fit<br/>2 files updated in this PR"]:::ok',
    );
    expect(x).not.toContain('refund.ts');
  });

  it('marks every file still using a removed function', () => {
    const x = renderXray({ impact: [group({ removed: true })], hotspots: [] })!;
    expect(x).toContain('orders.ts · removed');
    expect(x).toContain('retry.ts:41<br/>still uses it"]:::broken');
    expect(x).toContain('refund.ts:12<br/>still uses it"]:::broken');
    expect(x).not.toContain(':::ok');
  });

  it('adds functions in files that needed fixes before, but only next to something red', () => {
    const hotspots = [{ path: 'src/orders/orders.ts', fixes: 2, reverts: 1 }];
    expect(renderXray({ impact: [group({})], hotspots })).toBeNull();
    const x = renderXray({
      impact: [
        group({}),
        group({ target: 'cancelOrder', targetPath: 'src/x.ts', removed: true }),
      ],
      hotspots,
    })!;
    expect(x).toContain('fixed 3x before · re-read it"]:::risky');
  });

  it('draws nothing when every call still fits', () => {
    expect(
      renderXray({
        impact: [
          group({ signature: { changed: true, broken: [], checked: 2 } }),
        ],
        hotspots: [],
      }),
    ).toBeNull();
  });

  it('puts the worst first and caps boxes', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({
      path: `src/c${i}.ts`,
      line: i + 1,
      problem: 'passes 1 argument, now takes 2',
    }));
    const x = renderXray({
      impact: [
        group({
          target: 'fits',
          signature: { changed: true, broken: [], checked: 2 },
        }),
        group({
          target: 'breaks',
          signature: { changed: true, broken: many, checked: 6 },
        }),
      ],
      hotspots: [],
    })!;
    expect(x.indexOf('breaks')).toBeLessThan(x.indexOf('fits'));
    expect(x).toContain('+3 more');
    expect(x.match(/:::broken/g)).toHaveLength(4);
  });

  it('escapes labels so a name cannot break the diagram', () => {
    const x = renderXray({
      impact: [group({ target: 'get<"T">', removed: true })],
      hotspots: [],
    })!;
    expect(x).toContain('get#lt;#quot;T#quot;#gt;');
  });
});
