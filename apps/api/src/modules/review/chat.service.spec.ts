import { InstallationStatus, RepositoryVisibility } from '@prisma/client';

import { SynapseChatService } from './chat.service';
import { GithubReviewSource } from './github-source';
import { FakeLlm } from './testing';

const b64 = (s: string) => Buffer.from(s).toString('base64');
const NEW =
  'export function charge(amount) {\n  return pay(amount * 100);\n}\n';

function setup(
  o: { body?: string; user?: string; choose?: unknown; checks?: boolean } = {},
) {
  const prisma = {
    repository: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'r1',
        workspaceId: 'w1',
        owner: 'acme',
        name: 'app',
        fullName: 'acme/app',
        visibility: RepositoryVisibility.PUBLIC,
        prBotEnabled: true,
        installation: {
          installationId: 'i1',
          status: InstallationStatus.ACTIVE,
        },
      }),
    },
    scan: { findFirst: jest.fn().mockResolvedValue(null) },
    codeSymbol: { findMany: jest.fn() },
    symbolEdge: { findMany: jest.fn() },
    sourceFile: { findMany: jest.fn().mockResolvedValue([]) },
    pullRequestFile: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const writes: { path: string; body: { body: string } }[] = [];
  const github = {
    getForInstallation: jest.fn((_i: string, path: string) => {
      if (path.endsWith('/pulls/comments/77'))
        return Promise.resolve({
          id: 77,
          body: o.body ?? '@synapse why multiply by 100?',
          user: { login: 'dev', type: o.user ?? 'User' },
          path: 'src/billing.ts',
          line: 2,
          diff_hunk: '@@ -1 +1 @@',
        });
      if (path.endsWith('/issues/comments/78'))
        return Promise.resolve({
          id: 78,
          body: '@synapse summarize billing.ts',
          user: { type: 'User' },
        });
      if (path.endsWith('/pulls/5'))
        return Promise.resolve({
          title: 'Charge in cents',
          body: '',
          state: 'open',
          head: { sha: 'h' },
          base: { sha: 'b' },
        });
      if (path.includes('/pulls/5/files'))
        return Promise.resolve([
          {
            filename: 'src/billing.ts',
            status: 'modified',
            additions: 1,
            deletions: 1,
            patch:
              '@@ -1,3 +1,3 @@\n export function charge(amount) {\n-  return pay(amount);\n+  return pay(amount * 100);\n }',
          },
        ]);
      if (path.includes('/contents/'))
        return Promise.resolve({
          type: 'file',
          encoding: 'base64',
          content: b64(NEW),
        });
      return Promise.reject(new Error(`GET ${path}`));
    }),
    writeForInstallation: jest.fn(
      (_i: string, path: string, _m: string, body: { body: string }) => {
        writes.push({ path, body });
        return Promise.resolve({});
      },
    ),
  };
  const llm = new FakeLlm(() => ({
    answer: 'Line 2 converts rupees to paise for `pay`. cc @synapse',
  }));
  const plans = {
    prBotAllowed: jest.fn().mockResolvedValue(true),
    useAiCheck: jest.fn().mockResolvedValue(o.checks ?? true),
  };
  const llms = {
    choose: jest
      .fn()
      .mockResolvedValue(o.choose ?? { ok: true, tier: 'free', llm }),
  };
  const jobs = { enabled: false, enqueue: jest.fn(), process: jest.fn() };
  const service = new SynapseChatService(
    prisma as never,
    github as never,
    plans as never,
    llms as never,
    jobs,
  );
  return { service, writes, llm, plans };
}

describe('SynapseChatService', () => {
  const env = process.env.REVIEW_PR_BOT;
  beforeEach(() => (process.env.REVIEW_PR_BOT = '1'));
  afterAll(() => (process.env.REVIEW_PR_BOT = env));

  it('answers a review-thread question in the same thread, with the file context', async () => {
    const { service, writes, llm } = setup();
    await expect(
      service.answer({
        repositoryId: 'r1',
        number: 5,
        commentId: '77',
        kind: 'review',
      }),
    ).resolves.toBe('answered');
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].prompt).toContain('## src/billing.ts');
    expect(llm.calls[0].prompt).toContain('Question: why multiply by 100?');
    expect(writes).toEqual([
      {
        path: '/repos/acme/app/pulls/5/comments/77/replies',
        body: { body: 'Line 2 converts rupees to paise for `pay`. cc Synapse' },
      },
    ]);
  });

  it('answers a conversation comment as a PR comment', async () => {
    const { service, writes } = setup();
    await service.answer({
      repositoryId: 'r1',
      number: 5,
      commentId: '78',
      kind: 'issue',
    });
    expect(writes[0].path).toBe('/repos/acme/app/issues/5/comments');
  });

  it('ignores bots and says why when it cannot answer', async () => {
    let s = setup({ user: 'Bot' });
    expect(
      await s.service.answer({
        repositoryId: 'r1',
        number: 5,
        commentId: '77',
        kind: 'review',
      }),
    ).toBe('skipped');
    expect(s.writes).toHaveLength(0);
    s = setup({
      choose: {
        ok: false,
        reason: 'AI review on private repositories needs a paid plan',
      },
    });
    expect(
      await s.service.answer({
        repositoryId: 'r1',
        number: 5,
        commentId: '77',
        kind: 'review',
      }),
    ).toBe('no-answer');
    expect(s.writes[0].body.body).toContain('needs a paid plan');
    s = setup({
      choose: { ok: true, tier: 'paid', llm: new FakeLlm(() => ({})) },
      checks: false,
    });
    expect(
      await s.service.answer({
        repositoryId: 'r1',
        number: 5,
        commentId: '77',
        kind: 'review',
      }),
    ).toBe('no-answer');
  });
});

describe('GithubReviewSource', () => {
  it('reads files at base/head and finds callers from the scanned graph', async () => {
    const github = {
      getForInstallation: jest.fn((_i: string, path: string) => {
        if (path.includes('src/use.ts'))
          return Promise.resolve({
            type: 'file',
            encoding: 'base64',
            content: b64(
              "import { charge } from './billing';\nexport const x = charge(5);\n",
            ),
          });
        if (path.includes('ref=base'))
          return Promise.resolve({
            type: 'file',
            encoding: 'base64',
            content: b64('old'),
          });
        return Promise.resolve({
          type: 'file',
          encoding: 'base64',
          content: b64('new'),
        });
      }),
    };
    const prisma = {
      scan: { findFirst: jest.fn().mockResolvedValue({ id: 's1' }) },
      codeSymbol: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'sym', startLine: 1, file: { path: 'src/billing.ts' } },
          ]),
      },
      symbolEdge: {
        findMany: jest.fn().mockResolvedValue([
          {
            line: 2,
            fromSymbol: { startLine: 2, file: { path: 'src/use.ts' } },
          },
        ]),
      },
      sourceFile: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { path: 'src/billing.ts' },
            { path: 'src/billing.test.ts' },
          ]),
      },
      pullRequestFile: {
        findMany: jest.fn().mockResolvedValue([
          {
            pullRequest: {
              number: 3,
              title: 'fix: rounding',
              mergedAt: new Date('2026-11-01'),
              mergeCommitSha: 'abc',
            },
          },
        ]),
      },
    };
    const src = new GithubReviewSource(github as never, prisma as never, {
      repositoryId: 'r1',
      installationId: 'i1',
      owner: 'acme',
      name: 'app',
      base: 'base',
      head: 'head',
    });
    expect(await src.readOld('src/billing.ts')).toBe('old');
    expect(await src.readNew('src/billing.ts')).toBe('new');
    const hits = await src.search('charge', 10);
    expect(hits).toContainEqual({
      path: 'src/use.ts',
      line: 2,
      text: 'export const x = charge(5);',
    });
    expect(await src.listFiles()).toEqual([
      'src/billing.ts',
      'src/billing.test.ts',
    ]);
    expect(await src.history('src/billing.ts', 10)).toEqual([
      { sha: 'abc', title: 'fix: rounding', pr: 3, at: new Date('2026-11-01') },
    ]);
    // Reads are cached per (sha, path).
    await src.readNew('src/billing.ts');
    expect(
      github.getForInstallation.mock.calls.filter((c) =>
        String(c[1]).includes('billing.ts?ref=head'),
      ),
    ).toHaveLength(1);
  });

  it('returns null for missing files and never throws', async () => {
    const github = {
      getForInstallation: jest.fn().mockRejectedValue(new Error('404')),
    };
    const prisma = {
      scan: { findFirst: jest.fn().mockRejectedValue(new Error('db')) },
    };
    const src = new GithubReviewSource(github as never, prisma as never, {
      repositoryId: 'r1',
      installationId: 'i1',
      owner: 'a',
      name: 'b',
      base: 'x',
      head: 'y',
    });
    expect(await src.readNew('nope.ts')).toBeNull();
    expect(await src.search('foo', 5)).toEqual([]);
    expect(await src.listFiles()).toEqual([]);
  });
});
