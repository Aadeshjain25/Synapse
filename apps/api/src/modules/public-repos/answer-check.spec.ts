import { ConfigService } from '@nestjs/config';

import {
  buildPrompt,
  buildSnippets,
  engineConfidence,
  isOverviewQuestion,
  parseCandidates,
  validateCheck,
} from './answer-check';
import { AnswerCheckService, thinkingFor } from './answer-check.service';

const MAP = `# Edit map: Where is routing handled?
acme/app at abc1234 · confidence: high

## Where to change
1. backend/src/server.ts  ← entry point
   - POST /api/search L27–74
   - USE /users L16
2. backend/src/routes/users.ts
   - router L4
       callers: backend/src/server.ts:16

## Tests
- backend/tests/routes.test.ts`;

const file = (n: number) =>
  Array.from({ length: n }, (_, i) => `line ${i + 1}`);

describe('answer check helpers', () => {
  it('reads the engine confidence and candidates', () => {
    expect(engineConfidence(MAP)).toBe('high');
    expect(engineConfidence('no header')).toBe('low');
    expect(parseCandidates(MAP)).toEqual([
      {
        path: 'backend/src/server.ts',
        symbols: [
          { name: 'POST /api/search', startLine: 27, endLine: 74 },
          { name: 'USE /users', startLine: 16, endLine: 16 },
        ],
      },
      {
        path: 'backend/src/routes/users.ts',
        symbols: [{ name: 'router', startLine: 4, endLine: 4 }],
      },
    ]);
  });

  it('builds numbered snippets within each file', () => {
    const snippets = buildSnippets(
      parseCandidates(MAP),
      new Map([
        ['backend/src/server.ts', file(100)],
        ['backend/src/routes/users.ts', file(10)],
      ]),
    );
    expect(snippets.map((s) => [s.id, s.path, s.startLine, s.endLine])).toEqual(
      [
        [1, 'backend/src/server.ts', 25, 74],
        [2, 'backend/src/server.ts', 14, 16],
        [3, 'backend/src/routes/users.ts', 2, 4],
      ],
    );
    expect(snippets[0]?.code.split('\n')[0]).toBe('25| line 25');
    expect(buildPrompt('Where is routing handled?', snippets)).toContain(
      '### Snippet 3: backend/src/routes/users.ts (router)',
    );
    expect(
      buildPrompt('q', [{ ...snippets[0], path: 'examples/error/index.js' }]),
    ).toContain('examples/error/index.js (POST /api/search) [example app]');
  });

  it('keeps only picks that point at real snippets and lines', () => {
    const snippets = buildSnippets(
      parseCandidates(MAP),
      new Map([['backend/src/server.ts', file(100)]]),
    );
    const result = validateCheck(
      {
        notSure: false,
        summary: 'Routes are registered in server.ts.',
        picks: [
          { snippet: 1, startLine: 27, endLine: 40, why: 'the search route' },
          { snippet: 9, startLine: 1, endLine: 2, why: 'made up' },
          { snippet: 2, startLine: 500, endLine: 600, why: 'bad lines' },
        ],
      },
      snippets,
    );
    expect(result.notSure).toBe(false);
    expect(result.picks).toEqual([
      {
        path: 'backend/src/server.ts',
        symbol: 'POST /api/search',
        startLine: 27,
        endLine: 40,
        why: 'the search route',
      },
      // Out-of-range lines fall back to the snippet's own range.
      {
        path: 'backend/src/server.ts',
        symbol: 'USE /users',
        startLine: 14,
        endLine: 16,
        why: 'bad lines',
      },
    ]);
  });

  it('tells repo-wide questions from where-to-change ones', () => {
    for (const q of [
      'Give me its architecture',
      'How is the codebase structured?',
      'What does this project do?',
      'Walk me through the repo',
      'High-level overview please',
    ])
      expect(isOverviewQuestion(q)).toBe(true);
    for (const q of [
      'Where is routing handled?',
      'Where would I add rate limiting?',
      'Where are errors handled?',
    ])
      expect(isOverviewQuestion(q)).toBe(false);
  });

  it('is not sure when nothing real is left', () => {
    expect(validateCheck({ picks: [{ snippet: 42 }] }, [])).toEqual({
      notSure: true,
      summary: '',
      picks: [],
    });
    expect(validateCheck('garbage', []).notSure).toBe(true);
  });
});

describe('AnswerCheckService', () => {
  let fetchMock: jest.SpyInstance;
  const make = (ai: Record<string, unknown>) =>
    new AnswerCheckService({
      getOrThrow: () => ({
        geminiApiKey: 'k',
        geminiPaidApiKey: '',
        paidChecksPerMinute: 10,
        geminiModel: 'gemini-test',
        fallbackModel: '',
        checksPerDay: 2,
        checksPerMinute: 10,
        ...ai,
      }),
    } as unknown as ConfigService);
  const source = () => Promise.resolve(file(100));
  const reply = (text: string, status = 200) =>
    Promise.resolve(
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
        { status },
      ),
    );
  const good = JSON.stringify({
    notSure: false,
    summary: 'In server.ts.',
    picks: [{ snippet: 1, startLine: 27, endLine: 30, why: 'route' }],
  });

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('is off without a key', async () => {
    const r = await make({ geminiApiKey: '' }).check(
      'k1',
      'q',
      parseCandidates(MAP),
      source,
    );
    expect(r.status).toBe('off');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks, caches, and stops at the daily budget', async () => {
    fetchMock.mockImplementation(() => reply(good));
    const svc = make({});
    const first = await svc.check('a', 'q', parseCandidates(MAP), source);
    expect(first.status).toBe('checked');
    expect(first.result?.picks[0]).toMatchObject({
      path: 'backend/src/server.ts',
      startLine: 27,
    });
    // Same question again: from the cache, no request.
    await svc.check('a', 'q', parseCandidates(MAP), source);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await svc.check('b', 'q', parseCandidates(MAP), source);
    const third = await svc.check('c', 'q', parseCandidates(MAP), source);
    expect(third.status).toBe('limit');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to the second model when the first is overloaded', async () => {
    fetchMock
      .mockImplementationOnce(() => reply('', 503))
      .mockImplementationOnce(() => reply(good));
    const r = await make({ fallbackModel: 'lite' }).check(
      'x',
      'q',
      parseCandidates(MAP),
      source,
    );
    expect(r.status).toBe('checked');
    const calls = fetchMock.mock.calls as unknown[][];
    expect(String(calls[1]?.[0])).toContain('/models/lite:');

    fetchMock.mockImplementation(() => reply('', 503));
    expect(
      (await make({}).check('y', 'q', parseCandidates(MAP), source)).status,
    ).toBe('busy');
  });

  it('sums up the repo map, from the map only', async () => {
    fetchMock.mockImplementation(() =>
      reply(JSON.stringify({ summary: 'An Express app; start in server.ts.' })),
    );
    const r = await make({}).summarize(
      's',
      'architecture?',
      '# Map of acme/app',
    );
    expect(r).toEqual({
      status: 'checked',
      tier: 'free',
      result: {
        notSure: false,
        summary: 'An Express app; start in server.ts.',
        picks: [],
      },
    });
    const sent = JSON.parse(
      String(
        (fetchMock.mock.calls as unknown[][])[0]?.[1] &&
          ((fetchMock.mock.calls as unknown[][])[0]?.[1] as { body: string })
            .body,
      ),
    ) as { contents: { parts: { text: string }[] }[] };
    expect(sent.contents[0]?.parts[0]?.text).toContain('# Map of acme/app');
  });

  it('asks for little thinking, and retries without it if refused', async () => {
    expect(thinkingFor('gemini-2.5-flash')).toEqual({ thinkingBudget: 0 });
    expect(thinkingFor('gemini-3.1-flash-lite')).toEqual({
      thinkingLevel: 'minimal',
    });
    fetchMock
      .mockImplementationOnce(() => reply('', 400))
      .mockImplementationOnce(() => reply(good));
    const r = await make({}).check('th', 'q', parseCandidates(MAP), source);
    expect(r.status).toBe('checked');
    const bodies = (fetchMock.mock.calls as [string, { body: string }][]).map(
      (c) => JSON.parse(c[1].body) as { generationConfig: object },
    );
    expect(bodies[0]?.generationConfig).toHaveProperty('thinkingConfig');
    expect(bodies[1]?.generationConfig).not.toHaveProperty('thinkingConfig');
  });

  it('falls back when the first model times out', async () => {
    fetchMock
      .mockImplementationOnce(() =>
        Promise.reject(new Error('The operation was aborted due to timeout')),
      )
      .mockImplementationOnce(() => reply(good));
    const r = await make({ fallbackModel: 'lite' }).check(
      't',
      'q',
      parseCandidates(MAP),
      source,
    );
    expect(r.status).toBe('checked');
  });

  it('pauses a minute on Google 429 and keeps to the per-minute budget', async () => {
    fetchMock.mockImplementationOnce(() => reply('', 429));
    const svc = make({ checksPerDay: 50 });
    expect(
      (await svc.check('a', 'q', parseCandidates(MAP), source)).status,
    ).toBe('busy');
    expect(
      (await svc.check('b', 'q', parseCandidates(MAP), source)).status,
    ).toBe('busy');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementation(() => reply(good));
    const perMinute = make({ checksPerDay: 50, checksPerMinute: 1 });
    expect(
      (await perMinute.check('c', 'q', parseCandidates(MAP), source)).status,
    ).toBe('checked');
    expect(
      (await perMinute.check('d', 'q', parseCandidates(MAP), source)).status,
    ).toBe('busy');

    fetchMock.mockImplementationOnce(() => reply('not json'));
    expect(
      (await make({}).check('e', 'q', parseCandidates(MAP), source)).status,
    ).toBe('error');
  });

  const keyUsed = () =>
    (
      (fetchMock.mock.calls as unknown[][])[0]?.[1] as {
        headers: Record<string, string>;
      }
    ).headers['x-goog-api-key'];

  it('a paying workspace uses the paid key and is charged once', async () => {
    fetchMock.mockImplementation(() => reply(good));
    const svc = make({ geminiPaidApiKey: 'paid-k' });
    const charge = jest.fn(() => Promise.resolve(true));
    const r = await svc.check('p1', 'q', parseCandidates(MAP), source, {
      paid: true,
      charge,
    });
    expect(r).toMatchObject({ status: 'checked', tier: 'paid' });
    expect(keyUsed()).toBe('paid-k');
    // Cached: no second charge.
    await svc.check('p1', 'q', parseCandidates(MAP), source, {
      paid: true,
      charge,
    });
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it('a workspace out of paid checks falls back to the free key for public code only', async () => {
    fetchMock.mockImplementation(() => reply(good));
    const svc = make({ geminiPaidApiKey: 'paid-k' });
    const spent = () => Promise.resolve(false);
    const pub = await svc.check('f1', 'q', parseCandidates(MAP), source, {
      paid: true,
      charge: spent,
    });
    expect(pub).toMatchObject({ status: 'checked', tier: 'free' });
    expect(keyUsed()).toBe('k');

    fetchMock.mockClear();
    const priv = await svc.check('f2', 'q', parseCandidates(MAP), source, {
      paid: true,
      charge: spent,
      publicCode: false,
    });
    expect(priv.status).toBe('limit');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('private code never goes to the free key', async () => {
    fetchMock.mockImplementation(() => reply(good));
    const r = await make({}).check('x1', 'q', parseCandidates(MAP), source, {
      publicCode: false,
    });
    expect(r.status).toBe('off');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
