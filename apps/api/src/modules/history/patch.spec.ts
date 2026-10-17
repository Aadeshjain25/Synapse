import { parseHunkRanges, span } from './patch';

describe('parseHunkRanges', () => {
  it('reads new-side line ranges from hunk headers', () => {
    const patch = [
      '@@ -10,6 +10,8 @@ export class A {',
      ' context',
      '+added',
      '@@ -40 +42 @@',
      '-old',
      '+new',
      '@@ -50,3 +60,0 @@',
    ].join('\n');
    expect(parseHunkRanges(patch)).toEqual([
      { start: 10, end: 17 },
      { start: 42, end: 42 },
    ]);
  });

  it('handles missing patches (binary/huge files)', () => {
    expect(parseHunkRanges(undefined)).toEqual([]);
    expect(span([])).toBeNull();
  });

  it('span covers every range', () => {
    expect(
      span([
        { start: 42, end: 42 },
        { start: 10, end: 17 },
      ]),
    ).toEqual({ start: 10, end: 42 });
  });
});
