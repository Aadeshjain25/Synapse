import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PlanFile, PlanSymbol } from './plan';
import {
  chunks,
  EmbeddingCache,
  embedAll,
  normalize,
  semanticList,
  vectorRank,
  type Embedder,
} from './semantic';

const sym = (over: Partial<PlanSymbol>): PlanSymbol => ({
  id: 's',
  fileId: 'f1',
  name: 'x',
  qualifiedName: 'x',
  kind: 'FUNCTION',
  startLine: 1,
  endLine: 5,
  exported: true,
  usedBy: 0,
  ...over,
});

/** Fake model: one dimension per word in a tiny vocabulary of meanings. */
const MEANINGS = [
  ['throttle', 'rate', 'limit', 'limiting'],
  ['cookie', 'session'],
  ['render', 'view', 'template'],
];
const fake = (): Embedder & { calls: number } => {
  const e = {
    model: 'fake',
    dims: 3,
    calls: 0,
    embed(texts: string[]) {
      e.calls++;
      return Promise.resolve(
        texts.map((t) =>
          MEANINGS.map(
            (ws) => ws.filter((w) => t.toLowerCase().includes(w)).length + 0.01,
          ),
        ),
      );
    },
  };
  return e;
};

describe('semantic search', () => {
  const files: PlanFile[] = [
    { id: 'f1', path: 'src/middleware/throttle.ts' },
    { id: 'f2', path: 'src/view.ts' },
    { id: 'f3', path: 'src/throttle.spec.ts' },
  ];
  const symbols = [
    sym({
      id: 'a',
      fileId: 'f1',
      qualifiedName: 'throttle',
      words: 'too many requests',
    }),
    sym({
      id: 'b',
      fileId: 'f2',
      qualifiedName: 'View.render',
      kind: 'METHOD',
    }),
    sym({ id: 'c', fileId: 'f2', qualifiedName: 'TIMEOUT', kind: 'VARIABLE' }),
    sym({ id: 'd', fileId: 'f3', qualifiedName: 'throttleTest' }),
  ];

  it('chunks functions, methods and classes, never tests', () => {
    expect(chunks(files, symbols).map((c) => c.path)).toEqual([
      'src/middleware/throttle.ts',
      'src/view.ts',
    ]);
  });

  it('ranks a file by meaning when the task shares no keyword with its name', async () => {
    const list = await semanticList(
      fake(),
      null,
      'Add rate limiting to the login endpoint',
      files,
      symbols,
    );
    expect(list[0]).toBe('src/middleware/throttle.ts');
  });

  it('ranks files by their best chunk', () => {
    const v = (x: number[]) => normalize(x);
    expect(
      vectorRank(v([1, 0]), [
        { path: 'a.ts', vector: v([0, 1]) },
        { path: 'b.ts', vector: v([1, 1]) },
        { path: 'a.ts', vector: v([1, 0.1]) },
      ]).map((r) => r.path),
    ).toEqual(['a.ts', 'b.ts']);
  });

  it('never embeds the same chunk twice, across runs', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'emb-')), 'cache.jsonl');
    const e = fake();
    await embedAll(
      e,
      new EmbeddingCache(file),
      ['a cookie', 'a view'],
      'document',
    );
    const stats = { cached: 0, embedded: 0 };
    const again = await embedAll(
      e,
      new EmbeddingCache(file),
      ['a view', 'a cookie'],
      'document',
      stats,
    );
    expect(e.calls).toBe(1);
    expect(stats).toEqual({ cached: 2, embedded: 0 });
    expect(again[1][1]).toBeGreaterThan(0.9);
  });
});
