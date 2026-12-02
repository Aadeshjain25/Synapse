import { PrFlagOutcome, RepositoryVisibility } from '@prisma/client';

import {
  AI_REVIEW_KIND,
  AiReviewService,
  type AiReviewRequest,
} from './ai-review.service';
import { findingKey } from './pr-comments';
import { FakeLlm } from './testing';

const OLD = 'export function addTotals(a, b) {\n  return a + b;\n}\n';
const NEW = 'export function addTotals(a, b) {\n  return a - b;\n}\n';
const PATCH =
  '@@ -1,3 +1,3 @@\n export function addTotals(a, b) {\n-  return a + b;\n+  return a - b;\n }';
const b64 = (s: string) => Buffer.from(s).toString('base64');

interface Flag {
  repositoryId: string;
  number: number;
  kind: string;
  key: string;
  path: string;
  line: number | null;
  outcome: PrFlagOutcome;
  message: string | null;
  commentId: string | null;
  threadId: string | null;
  thumbsUp: number;
  thumbsDown: number;
  raisedAt: Date;
  reason?: string;
}

function makePrisma(flags: Flag[]) {
  const match = (f: Flag, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      const val = (f as unknown as Record<string, unknown>)[k];
      if (v && typeof v === 'object' && 'in' in v)
        return (v as { in: unknown[] }).in.includes(val);
      if (v && typeof v === 'object' && 'gt' in v)
        return (val as number) > (v as { gt: number }).gt;
      if (v && typeof v === 'object' && 'not' in v) return val !== v.not;
      return val === v;
    });
  return {
    prFlag: {
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(flags.filter((f) => match(f, where))),
      ),
      createMany: jest.fn(({ data }: { data: Partial<Flag>[] }) => {
        for (const d of data)
          if (!flags.some((f) => f.key === d.key))
            flags.push({
              outcome: PrFlagOutcome.OPEN,
              threadId: null,
              thumbsUp: 0,
              thumbsDown: 0,
              raisedAt: new Date(),
              message: null,
              commentId: null,
              line: null,
              ...d,
            } as Flag);
        return Promise.resolve({ count: data.length });
      }),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Partial<Flag>;
        }) => {
          const hit = flags.filter((f) => match(f, where));
          hit.forEach((f) => Object.assign(f, data));
          return Promise.resolve({ count: hit.length });
        },
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { repositoryId_number_key: { key: string } };
          data: Partial<Flag>;
        }) => {
          const f = flags.find(
            (x) => x.key === where.repositoryId_number_key.key,
          )!;
          Object.assign(f, data);
          return Promise.resolve(f);
        },
      ),
    },
    scan: { findFirst: jest.fn().mockResolvedValue(null) },
    codeSymbol: { findMany: jest.fn().mockResolvedValue([]) },
    symbolEdge: { findMany: jest.fn().mockResolvedValue([]) },
    sourceFile: { findMany: jest.fn().mockResolvedValue([]) },
    pullRequestFile: { findMany: jest.fn().mockResolvedValue([]) },
  };
}

function makeGithub(
  opts: {
    compare?: { status: string; files: unknown[] };
    config?: string;
    reviewComments?: unknown[];
  } = {},
) {
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const graphql: { query: string; vars: Record<string, unknown> }[] = [];
  const github = {
    getForInstallation: jest.fn((_id: string, path: string) => {
      if (path.includes('/contents/.synapse.yml'))
        return opts.config
          ? Promise.resolve({ content: b64(opts.config), encoding: 'base64' })
          : Promise.reject(new Error('404'));
      if (path.includes('/contents/src/util.ts'))
        return Promise.resolve({
          type: 'file',
          encoding: 'base64',
          content: b64(
            path.includes('ref=base') || path.includes('ref=mb') ? OLD : NEW,
          ),
        });
      if (path.includes('/contents/')) return Promise.reject(new Error('404'));
      if (/\/compare\/base\.\.\./.test(path))
        return Promise.resolve({ merge_base_commit: { sha: 'mb' } });
      if (path.includes('/compare/'))
        return Promise.resolve(opts.compare ?? { status: 'ahead', files: [] });
      if (/\/reviews\/\d+\/comments/.test(path))
        return Promise.resolve(opts.reviewComments ?? []);
      if (path.includes('/pulls/7/comments'))
        return Promise.resolve(opts.reviewComments ?? []);
      return Promise.reject(new Error(`unexpected GET ${path}`));
    }),
    writeForInstallation: jest.fn(
      (
        _id: string,
        path: string,
        _m: string,
        body: Record<string, unknown>,
      ) => {
        writes.push({ path, body });
        return Promise.resolve({ id: 99 });
      },
    ),
    graphqlForInstallation: jest.fn(
      (_id: string, query: string, vars: Record<string, unknown>) => {
        graphql.push({ query, vars });
        if (query.includes('reviewThreads'))
          return Promise.resolve({
            repository: {
              pullRequest: {
                reviewThreads: {
                  nodes: [
                    {
                      id: 'T1',
                      isResolved: false,
                      comments: { nodes: [{ databaseId: 501 }] },
                    },
                  ],
                },
              },
            },
          });
        return Promise.resolve({});
      },
    ),
  };
  return { github, writes, graphql };
}

const answer = (raise: boolean) => (prompt: string) => {
  if (prompt.includes('final checker'))
    return { keep: [{ id: 0, confidence: 0.9 }] };
  if (
    raise &&
    prompt.includes('## File: src/util.ts') &&
    prompt.includes('senior engineer')
  )
    return [
      {
        line: 2,
        quote: 'return a - b;',
        issue: 'addTotals subtracts: addTotals(1, 2) returns -1.',
        severity: 'high',
        suggestion: '  return a + b;',
      },
    ];
  return [];
};

function setup(
  o: {
    flags?: Flag[];
    raise?: boolean;
    github?: Parameters<typeof makeGithub>[0];
    choose?: unknown;
    useAiReview?: boolean;
  } = {},
) {
  const flags = o.flags ?? [];
  const prisma = makePrisma(flags);
  const gh = makeGithub(o.github);
  const llm = new FakeLlm(answer(o.raise ?? true));
  const plans = {
    useAiReview: jest.fn().mockResolvedValue(o.useAiReview ?? true),
  };
  const llms = {
    choose: jest
      .fn()
      .mockResolvedValue(o.choose ?? { ok: true, tier: 'free', llm }),
  };
  const service = new AiReviewService(
    prisma as never,
    gh.github as never,
    plans as never,
    llms as never,
  );
  return { service, prisma, flags, llm, plans, ...gh };
}

const req = (o: Partial<AiReviewRequest> = {}): AiReviewRequest => ({
  repo: {
    id: 'r1',
    workspaceId: 'w1',
    owner: 'acme',
    name: 'app',
    visibility: RepositoryVisibility.PUBLIC,
  },
  installationId: 'i1',
  number: 7,
  title: 'Refactor totals',
  baseSha: 'base',
  headSha: 'h1',
  files: [
    {
      filename: 'src/util.ts',
      status: 'modified',
      additions: 1,
      deletions: 1,
      patch: PATCH,
    },
  ],
  previousSha: null,
  ...o,
});

describe('AiReviewService', () => {
  const env = process.env.REVIEW_PR_BOT;
  beforeEach(() => (process.env.REVIEW_PR_BOT = '1'));
  afterAll(() => (process.env.REVIEW_PR_BOT = env));

  it('is off unless REVIEW_PR_BOT is on', async () => {
    process.env.REVIEW_PR_BOT = '';
    const { service } = setup();
    expect(await service.review(req())).toBeNull();
  });

  it('posts new findings as one review with inline comments and a suggestion', async () => {
    const { service, writes, flags } = setup({
      github: { reviewComments: [] },
    });
    const out = (await service.review(req()))!;
    expect(out.posted).toBe(1);
    expect(writes).toHaveLength(1);
    expect(writes[0].path).toBe('/repos/acme/app/pulls/7/reviews');
    expect(writes[0].body).toMatchObject({ commit_id: 'h1', event: 'COMMENT' });
    const [comment] = writes[0].body.comments as {
      path: string;
      line: number;
      side: string;
      body: string;
    }[];
    expect(comment).toMatchObject({
      path: 'src/util.ts',
      line: 2,
      side: 'RIGHT',
    });
    expect(comment.body).toContain('```suggestion\n  return a + b;\n```');
    expect(comment.body).toMatch(/<!-- synapse:finding key=ai:\w+ -->/);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      kind: AI_REVIEW_KIND,
      path: 'src/util.ts',
      line: 2,
      outcome: 'OPEN',
    });
    expect(out.section).toContain('1 issue to look at');
  });

  it('never reposts a finding already posted on this PR', async () => {
    const key = findingKey({
      file: 'src/util.ts',
      quote: 'return a - b;',
      issue: 'addTotals subtracts: addTotals(1, 2) returns -1.',
      origin: 'finder',
    });
    const flags: Flag[] = [
      {
        repositoryId: 'r1',
        number: 7,
        kind: AI_REVIEW_KIND,
        key,
        path: 'src/util.ts',
        line: 2,
        outcome: PrFlagOutcome.OPEN,
        message: 'x',
        commentId: '501',
        threadId: null,
        thumbsUp: 0,
        thumbsDown: 0,
        raisedAt: new Date(),
      },
    ];
    const { service, writes } = setup({
      flags,
      github: {
        compare: {
          status: 'ahead',
          files: [
            {
              filename: 'src/util.ts',
              status: 'modified',
              patch:
                '@@ -1,3 +1,3 @@\n export function addTotals(a, b) {\n-  return a  - b;\n+  return a - b;\n }',
            },
          ],
        },
      },
    });
    const out = (await service.review(
      req({ previousSha: 'h0', headSha: 'h1' }),
    ))!;
    expect(out.posted).toBe(0);
    expect(writes).toHaveLength(0);
    expect(out.fixed).toBe(0);
  });

  it('re-reviews only new lines and resolves the thread of a finding the push fixed', async () => {
    const flags: Flag[] = [
      {
        repositoryId: 'r1',
        number: 7,
        kind: AI_REVIEW_KIND,
        key: 'ai:old',
        path: 'src/util.ts',
        line: 2,
        outcome: PrFlagOutcome.OPEN,
        message: 'subtracts',
        commentId: '501',
        threadId: null,
        thumbsUp: 0,
        thumbsDown: 0,
        raisedAt: new Date(),
      },
    ];
    const { service, writes, graphql, llm } = setup({
      flags,
      raise: false,
      github: {
        compare: {
          status: 'ahead',
          files: [
            {
              filename: 'src/util.ts',
              status: 'modified',
              patch:
                '@@ -1,3 +1,3 @@\n export function addTotals(a, b) {\n-  return a - b;\n+  return a + b;\n }',
            },
          ],
        },
      },
    });
    const out = (await service.review(
      req({ previousSha: 'h1', headSha: 'h2' }),
    ))!;
    expect(out.fixed).toBe(1);
    expect(writes).toHaveLength(0);
    expect(
      graphql.find((g) => g.query.includes('resolveReviewThread'))?.vars,
    ).toEqual({ id: 'T1' });
    expect(flags[0]).toMatchObject({ outcome: 'ACTED', reason: 'fixed' });
    expect(out.section).toContain('1 earlier finding was fixed');
    expect(llm.calls.length).toBeGreaterThan(0);
  });

  it('skips a push with no new code changes, without charging the plan', async () => {
    const { service, plans } = setup({
      github: {
        compare: {
          status: 'ahead',
          files: [{ filename: 'img.png', status: 'modified' }],
        },
      },
    });
    const out = (await service.review(req({ previousSha: 'h0' })))!;
    expect(out.skipped).toBe('no new code since the last review');
    expect(plans.useAiReview).not.toHaveBeenCalled();
  });

  it('skips trivial PRs, disabled repos, used-up plans and private code without a paid key', async () => {
    let s = setup();
    expect(
      (await s.service.review(
        req({
          files: [
            {
              filename: 'README.md',
              status: 'modified',
              patch: '@@ -1 +1 @@\n-a\n+b',
            },
          ],
        }),
      ))!.skipped,
    ).toBe('only documentation changed');
    s = setup({ github: { config: 'enabled: false' } });
    expect((await s.service.review(req()))!.skipped).toBe(
      'turned off in .synapse.yml',
    );
    s = setup({ useAiReview: false });
    expect((await s.service.review(req()))!.skipped).toMatch(/used up/);
    s = setup({
      choose: {
        ok: false,
        reason: 'AI review on private repositories needs a paid plan',
      },
    });
    const out = (await s.service.review(req()))!;
    expect(out.skipped).toMatch(/paid plan/);
    expect(s.llm.calls).toHaveLength(0);
    expect(s.writes).toHaveLength(0);
  });

  it('passes team rules, ignore globs and the 👎 list to the reviewer', async () => {
    const flags: Flag[] = [
      {
        repositoryId: 'r1',
        number: 3,
        kind: AI_REVIEW_KIND,
        key: 'ai:x',
        path: 'a.ts',
        line: 1,
        outcome: PrFlagOutcome.IGNORED,
        message: 'Consider adding a null check on config',
        commentId: '1',
        threadId: null,
        thumbsUp: 0,
        thumbsDown: 2,
        raisedAt: new Date(),
      },
    ];
    const { service, llm } = setup({
      flags,
      github: {
        config: 'rules:\n  - Totals are always added\nignore: ["docs/**"]',
      },
    });
    await service.review(
      req({
        files: [
          ...req().files,
          {
            filename: 'docs/x.ts',
            status: 'modified',
            patch: '@@ -1 +1 @@\n-a\n+b',
          },
        ],
      }),
    );
    const finder = llm.calls.find((c) =>
      c.prompt.includes('## File: src/util.ts'),
    )!.prompt;
    expect(finder).toContain('Totals are always added');
    expect(finder).toContain('Consider adding a null check on config');
    expect(llm.calls.some((c) => c.prompt.includes('## File: docs/x.ts'))).toBe(
      false,
    );
  });

  it('stores 👍/👎 reactions read from GitHub on the matching flags', async () => {
    const key = 'ai:abc';
    const flags: Flag[] = [
      {
        repositoryId: 'r1',
        number: 7,
        kind: AI_REVIEW_KIND,
        key,
        path: 'src/util.ts',
        line: 2,
        outcome: PrFlagOutcome.OPEN,
        message: 'm',
        commentId: null,
        threadId: null,
        thumbsUp: 0,
        thumbsDown: 0,
        raisedAt: new Date(),
      },
    ];
    const { service } = setup({
      flags,
      github: {
        reviewComments: [
          {
            id: 501,
            body: `x\n<!-- synapse:finding key=${key} -->`,
            reactions: { '+1': 1, '-1': 3 },
          },
        ],
      },
    });
    await service.syncReactions(req());
    expect(flags[0]).toMatchObject({
      thumbsUp: 1,
      thumbsDown: 3,
      commentId: '501',
    });
    expect(await service.dontFlag('r1')).toEqual(['m']);
  });
});
