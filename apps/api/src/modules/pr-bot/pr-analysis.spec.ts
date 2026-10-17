import {
  COMMENT_MARKER,
  areaOf,
  assessRisk,
  renderComment,
  sensitiveAreas,
  suggestSplit,
  type ChangedFile,
  type ReviewModel,
} from './pr-analysis';
import { parseHunkRanges } from '../history/patch';

const file = (path: string, lines = 10, status = 'modified'): ChangedFile => ({
  path,
  previousPath: null,
  status,
  additions: lines,
  deletions: 0,
  oldRanges: [],
});

describe('parseHunkRanges (old side)', () => {
  it('reads the base side of each hunk; insertions mark their anchor line', () => {
    const patch = [
      '@@ -12,7 +12,9 @@ class A {',
      ' x',
      '@@ -40,0 +43,3 @@',
      '+y',
      '@@ -0,0 +1,2 @@',
    ].join('\n');
    expect(parseHunkRanges(patch, 'old')).toEqual([
      { start: 12, end: 18 },
      { start: 40, end: 40 },
    ]);
    expect(parseHunkRanges(undefined, 'old')).toEqual([]);
  });
});

describe('assessRisk', () => {
  const base = {
    files: 2,
    lines: 40,
    dependentFiles: 0,
    removedStillUsed: 0,
    sensitive: [],
    hotspots: [],
    flags: [],
  };

  it('calls a small contained change low risk', () => {
    expect(assessRisk(base)).toEqual({
      level: 'LOW',
      reasons: ['small, contained change'],
    });
  });

  it('explains every point it adds', () => {
    const risk = assessRisk({
      ...base,
      files: 14,
      lines: 900,
      dependentFiles: 9,
      removedStillUsed: 2,
      sensitive: ['auth'],
      hotspots: [{ path: 'a.ts', fixes: 0, reverts: 1 }],
    });
    expect(risk.level).toBe('HIGH');
    expect(risk.reasons).toEqual([
      'large change (14 files, 900 lines): harder to review',
      'removes code that 2 places outside this PR still use',
      '9 other files depend on the changed code',
      'touches auth',
      'a file that has needed fixes or reverts before',
    ]);
  });

  it('is medium for a mid-size change in a sensitive area', () => {
    expect(
      assessRisk({ ...base, lines: 150, sensitive: ['payments'] }).level,
    ).toBe('MEDIUM');
  });
});

describe('sensitiveAreas', () => {
  it('spots auth, payments, schema and config', () => {
    expect(
      sensitiveAreas([
        'apps/api/src/modules/auth/auth.service.ts',
        'apps/api/src/billing/invoice.ts',
        'packages/database/prisma/schema.prisma',
        'README.md',
      ]),
    ).toEqual(['auth', 'payments', 'database schema']);
  });
});

describe('suggestSplit', () => {
  it('stays quiet for small PRs', () => {
    expect(suggestSplit([file('a.ts'), file('b.ts')])).toBeNull();
  });

  it('groups a big PR by area, data and shared code first', () => {
    const files = [
      ...Array.from({ length: 6 }, (_, i) =>
        file(`apps/web/components/explore/f${i}.tsx`, 40),
      ),
      ...Array.from({ length: 6 }, (_, i) =>
        file(`apps/api/src/modules/explore/f${i}.ts`, 30),
      ),
      file('packages/database/prisma/schema.prisma', 20),
    ];
    expect(suggestSplit(files)).toEqual([
      { area: 'packages/database/prisma', files: 1, lines: 20 },
      { area: 'apps/api/modules/explore', files: 6, lines: 180 },
      { area: 'apps/web/components/explore', files: 6, lines: 240 },
    ]);
  });

  it('names areas without the noise', () => {
    expect(areaOf('apps/api/src/modules/auth/x.ts')).toBe(
      'apps/api/modules/auth',
    );
    expect(areaOf('src/lib/util.ts')).toBe('src/lib');
    expect(areaOf('README.md')).toBe('(root)');
  });
});

describe('renderComment', () => {
  const model: ReviewModel = {
    number: 7,
    files: [file('src/payments/webhook.ts', 12)],
    additions: 12,
    deletions: 3,
    impact: [
      {
        target: 'charge',
        targetPath: 'src/payments/webhook.ts',
        removed: false,
        callers: [
          { path: 'src/main.ts', line: 2, caller: 'main' },
          { path: 'src/a.ts', line: 5, caller: 'a' },
          { path: 'src/b.ts', line: 9, caller: 'b' },
          { path: 'src/c.ts', line: 1, caller: 'c' },
        ],
      },
    ],
    dependentFiles: 4,
    why: [
      {
        path: 'src/payments/webhook.ts',
        startLine: 1,
        endLine: 3,
        summary: 'Retry charges once before failing',
        pullRequest: 3,
        url: 'https://github.com/acme/shop/pull/3',
        confirmed: true,
      },
    ],
    flags: [
      {
        kind: 'duplicate',
        path: 'src/x.ts',
        line: 4,
        message: '`fmt` looks identical to existing `format`: reuse it?',
      },
    ],
    hotspots: [{ path: 'src/payments/webhook.ts', fixes: 2, reverts: 1 }],
    owners: [{ login: 'riya', pullRequests: 4 }],
    tests: ['src/payments/webhook.spec.ts'],
    risk: { level: 'MEDIUM', reasons: ['touches payments'] },
    split: null,
    exploreUrl: 'https://asksynapse.in/workspaces/w/repositories/r',
    scanned: true,
  };

  it('renders the context a reviewer needs, marked for later edits', () => {
    const body = renderComment(model);
    expect(body.startsWith(COMMENT_MARKER)).toBe(true);
    expect(body).toContain(
      '**Risk: 🟡 Medium** · 1 file, +12 −3 · 4 files depend on the changed code',
    );
    expect(body).toContain(
      '- `webhook.ts` L1–3: **Retry charges once before failing** ([#3](https://github.com/acme/shop/pull/3)) ✓',
    );
    expect(body).toContain(
      '- `charge` is used by `main.ts`:2, `a.ts`:5, `b.ts`:9 and 1 more',
    );
    expect(body).toContain('`fmt` looks identical');
    expect(body).toContain('- `webhook.ts`: 2 fix PRs and 1 revert before');
    expect(body).toContain('`src/payments/webhook.spec.ts`');
    expect(body).toContain('**riya** (4 PRs) · no blame, just context');
    // No @-mentions: the bot never pings people.
    expect(body).not.toMatch(/@riya/);
    expect(body).toContain('[open in Synapse](https://asksynapse.in/');
  });

  it('says so when the repository has not been scanned yet', () => {
    const body = renderComment({ ...model, scanned: false });
    expect(body).toContain('still mapping this repository');
    expect(body).not.toContain('Risk');
  });
});
