import { parseFile } from '../scans/pipeline/graph/parse-file';
import { recheckFirst } from './recheck';

const code = [
  'export function small() {', // 1
  '  return 1;', // 2
  '}', // 3
  'export function big(a: number) {', // 4
  '  const x = a + 1;', // 5
  '  const y = x * 2;', // 6
  '  return y;', // 7
  '}', // 8
].join('\n');

describe('recheckFirst', () => {
  const parsed = [
    {
      path: 'src/math.ts',
      ranges: [
        { start: 2, end: 2 },
        { start: 5, end: 7 },
      ],
      analysis: parseFile('src/math.ts', code),
    },
  ];

  it('puts the most rewritten function first', () => {
    const r = recheckFirst(parsed, () => 0);
    expect(r.map((x) => x.name)).toEqual(['big', 'small']);
    expect(r[0]).toMatchObject({ line: 4, changed: 3 });
  });

  it('breaks near ties by how widely a function is used', () => {
    const r = recheckFirst(
      [
        {
          ...parsed[0],
          ranges: [
            { start: 2, end: 2 },
            { start: 5, end: 5 },
          ],
        },
      ],
      (_p, name) => (name === 'small' ? 20 : 0),
    );
    expect(r[0].name).toBe('small');
  });

  it('says nothing when only one function changed', () => {
    expect(
      recheckFirst([{ ...parsed[0], ranges: [{ start: 5, end: 5 }] }], () => 0),
    ).toEqual([]);
  });
});
