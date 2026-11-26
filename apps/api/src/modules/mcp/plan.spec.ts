import {
  triggerWords,
  isSettingTask,
  namedSymbols,
  settingsHome,
  taskWords,
  uncoveredWords,
  buildPlan,
  findSymbols,
  isBroad,
  rerankPatterns,
  testsFor,
  orderTests,
  testCommands,
  tokenize,
  baseName,
  sidePathWeight,
  type PlanSymbol,
} from './plan';

const files = [
  { id: 'f1', path: 'apps/api/src/modules/auth/token.service.ts' },
  { id: 'f2', path: 'apps/api/src/modules/auth/auth.controller.ts' },
  { id: 'f3', path: 'apps/api/src/modules/auth/token.service.spec.ts' },
  { id: 'f4', path: 'apps/api/src/modules/billing/invoice.service.ts' },
  { id: 'f5', path: 'apps/api/src/common/rate-limit.ts' },
  { id: 'f6', path: 'packages/database/prisma/schema.prisma.ts' },
];

const sym = (
  id: string,
  fileId: string,
  qualifiedName: string,
  usedBy = 1,
  kind = 'METHOD',
): PlanSymbol => ({
  id,
  fileId,
  name: qualifiedName.split('.').pop() as string,
  qualifiedName,
  kind,
  startLine: 10,
  endLine: 30,
  exported: true,
  usedBy,
});

const symbols = [
  sym('s1', 'f1', 'TokenService.rotateRefreshToken', 3),
  sym('s2', 'f1', 'TokenService.hashToken', 5),
  sym('s3', 'f2', 'AuthController.refresh', 0),
  sym('s4', 'f4', 'InvoiceService.create', 2),
  sym('s5', 'f5', 'rateLimit', 4, 'FUNCTION'),
  sym('s6', 'f6', 'RefreshTokenModel', 1, 'CLASS'),
];

describe('tokenize', () => {
  it('splits camelCase and paths, drops filler words, light stemming', () => {
    expect(tokenize('Add rate limiting to the refreshTokens endpoint')).toEqual(
      ['rate', 'limit', 'refresh', 'token', 'endpoint'],
    );
    expect(tokenize('apps/api/src/modules/auth')).toEqual([
      'app',
      'api',
      'src',
      'modul',
      'auth',
    ]);
  });
});

describe('buildPlan', () => {
  const plan = buildPlan({
    task: 'Add rate limiting to the refresh token endpoint',
    hints: [],
    files,
    symbols,
    decisions: [
      {
        summary: 'Rotate refresh tokens and revoke the family on reuse',
        rationale: null,
        confirmed: true,
        pullRequest: 12,
        path: 'apps/api/src/modules/auth/token.service.ts',
        startLine: 10,
        endLine: 30,
      },
    ],
    importers: new Map([
      [
        'apps/api/src/modules/auth/token.service.ts',
        [
          'apps/api/src/modules/auth/auth.controller.ts',
          'apps/api/src/modules/auth/token.service.spec.ts',
        ],
      ],
    ]),
    deadCode: new Map([
      [
        'apps/api/src/modules/auth/auth.controller.ts',
        ['AuthController.legacy'],
      ],
    ]),
  });

  it('ranks the files the task touches; skips unrelated ones and tests', () => {
    const paths = plan.files.map((f) => f.path);
    // "…endpoint": the controller (where the request comes in) goes first,
    // then the best-matching helper.
    expect(paths[0]).toBe('apps/api/src/modules/auth/auth.controller.ts');
    expect(plan.files[0].entry).toBe(true);
    // Next: the token service and the rate-limit helper, in either order.
    expect(paths.slice(1, 3).sort()).toEqual([
      'apps/api/src/common/rate-limit.ts',
      'apps/api/src/modules/auth/token.service.ts',
    ]);
    expect(paths).toContain('apps/api/src/common/rate-limit.ts');
    expect(paths).toContain('apps/api/src/modules/auth/auth.controller.ts');
    expect(paths).not.toContain(
      'apps/api/src/modules/billing/invoice.service.ts',
    );
    expect(paths.some((p) => p.includes('.spec.'))).toBe(false);
    const tokenFile = plan.files.find((f) =>
      f.path.endsWith('token.service.ts'),
    );
    expect(tokenFile?.symbols[0].qualifiedName).toBe(
      'TokenService.rotateRefreshToken',
    );
  });

  it('suggests existing code to reuse', () => {
    expect(plan.reuse.map((r) => r.qualifiedName)).toContain('rateLimit');
  });

  it('lists guardrails, tests and small steps in a safe order', () => {
    expect(plan.guardrails).toEqual(
      expect.arrayContaining([
        'Keep: "Rotate refresh tokens and revoke the family on reuse" (apps/api/src/modules/auth/token.service.ts L10–30, PR #12)',
        expect.stringContaining(
          'auth.controller.ts has unused code (AuthController.legacy)',
        ),
      ]),
    );
    expect(plan.tests).toEqual([
      'apps/api/src/modules/auth/token.service.spec.ts',
    ]);
    const titles = plan.steps.map((s) => s.title);
    expect(titles.indexOf('Data and types')).toBeLessThan(
      titles.indexOf('API and routes'),
    );
  });

  it('honours paths the agent already knows', () => {
    const hinted = buildPlan({
      task: 'tweak copy',
      hints: ['apps/api/src/modules/billing/invoice.service.ts'],
      files,
      symbols,
      decisions: [],
      importers: new Map(),
      deadCode: new Map(),
    });
    expect(hinted.files[0].path).toBe(
      'apps/api/src/modules/billing/invoice.service.ts',
    );
  });

  it('keeps the score order when the task names no entry point', () => {
    const other = buildPlan({
      task: 'rotate the refresh token family',
      hints: [],
      files,
      symbols,
      decisions: [],
      importers: new Map(),
      deadCode: new Map(),
    });
    expect(other.files[0].path).toBe(
      'apps/api/src/modules/auth/token.service.ts',
    );
    expect(other.files.some((f) => f.entry)).toBe(false);
  });
});

describe('buildPlan precision', () => {
  it('drops weak tail matches and broad "PR edited the file" decisions', () => {
    const noisy = buildPlan({
      task: 'Add rate limiting to the refresh token endpoint',
      hints: [],
      files: [
        ...files,
        { id: 'f7', path: 'apps/api/src/modules/mcp/api-tokens.controller.ts' },
      ],
      symbols: [...symbols, sym('s7', 'f7', 'ApiTokensController.list', 1)],
      decisions: [
        {
          summary: 'MCP server for Claude Code and Cursor',
          rationale: null,
          confirmed: false,
          pullRequest: 36,
          path: 'apps/api/src/modules/auth/token.service.ts',
          startLine: 1,
          endLine: 60,
        },
      ],
      importers: new Map(),
      deadCode: new Map(),
    });
    const paths = noisy.files.map((f) => f.path);
    expect(paths).toContain('apps/api/src/modules/auth/token.service.ts');
    expect(paths).not.toContain(
      'apps/api/src/modules/mcp/api-tokens.controller.ts',
    );
    expect(noisy.files.flatMap((f) => f.decisions)).toEqual([]);
    expect(noisy.guardrails.join(' ')).not.toContain('MCP server');
  });

  it('isBroad: long unconfirmed links only', () => {
    expect(isBroad({ confirmed: false, startLine: 1, endLine: 60 })).toBe(true);
    expect(isBroad({ confirmed: true, startLine: 1, endLine: 60 })).toBe(false);
    expect(isBroad({ confirmed: false, startLine: 10, endLine: 20 })).toBe(
      false,
    );
  });
});

describe('buildPlan in a real-size repo (common words count less)', () => {
  const base = 'apps/api/src/modules';
  const realFiles = [
    { id: 'ac', path: `${base}/auth/auth.controller.ts` },
    { id: 'as', path: `${base}/auth/auth.service.ts` },
    { id: 'ts', path: `${base}/auth/token.service.ts` },
    { id: 'os', path: `${base}/oauth/oauth.service.ts` },
    { id: 'oc', path: `${base}/oauth/oauth.controller.ts` },
    { id: 'gh', path: `${base}/github/github-api.service.ts` },
    { id: 'at', path: `${base}/mcp/api-tokens.service.ts` },
    { id: 'iv', path: `${base}/workspaces/invitations.service.ts` },
    { id: 'wl', path: 'apps/web/lib/api-tokens.ts' },
    ...Array.from({ length: 16 }, (_, i) => ({
      id: `x${i}`,
      path: `${base}/area${i}/thing${i}.service.ts`,
    })),
  ];
  const realSymbols = [
    sym('r1', 'ac', 'AuthController.refresh', 0),
    sym('r2', 'ac', 'AuthController.refreshCookie', 2),
    sym('r3', 'ac', 'CREDENTIAL_LIMIT', 2, 'VARIABLE'),
    sym('r4', 'as', 'AuthService.refresh', 1),
    sym('r5', 'ts', 'TokenService.generateRefreshToken', 2),
    sym('r6', 'ts', 'TokenService.hashToken', 4),
    sym('r7', 'os', 'OAuthService.refresh', 1),
    sym('r8', 'os', 'OAuthService.token', 1),
    sym('r9', 'oc', 'OAuthController.token', 0),
    sym('r10', 'gh', 'GithubApiService.getInstallationToken', 7),
    sym('r11', 'at', 'ApiTokensService.resolve', 1),
    sym('r12', 'iv', 'InvitationsService.token', 1),
    sym('r13', 'wl', 'apiTokensApi', 2, 'VARIABLE'),
  ];
  const plan = buildPlan({
    task: 'add rate limiting to the refresh token endpoint',
    hints: [],
    files: realFiles,
    symbols: realSymbols,
    decisions: [
      {
        summary: 'Fewer tokens for AI agents',
        rationale: null,
        confirmed: false,
        fromTitle: true,
        pullRequest: 37,
        path: `${base}/auth/token.service.ts`,
        startLine: 10,
        endLine: 20,
      },
    ],
    importers: new Map([
      [`${base}/auth/token.service.ts`, [`${base}/auth/auth.service.ts`]],
      [`${base}/auth/auth.service.ts`, [`${base}/auth/auth.controller.ts`]],
    ]),
    deadCode: new Map(),
  });

  it('starts at the endpoint and stays in its area', () => {
    const paths = plan.files.map((f) => f.path);
    expect(paths[0]).toBe(`${base}/auth/auth.controller.ts`);
    expect(paths.some((p) => p.includes('/oauth/'))).toBe(false);
    expect(paths.some((p) => p.includes('/github/'))).toBe(false);
    // The handler itself before the helper that merely contains the word.
    expect(plan.files[0].symbols[0].qualifiedName).toBe(
      'AuthController.refresh',
    );
  });

  it("doesn't suggest reusing things that only share a common word", () => {
    expect(plan.reuse.map((r) => r.qualifiedName)).not.toContain(
      'GithubApiService.getInstallationToken',
    );
  });

  it('ignores "decisions" that are only a PR title', () => {
    expect(plan.files.flatMap((f) => f.decisions)).toEqual([]);
    expect(plan.guardrails.join(' ')).not.toContain('Fewer tokens');
  });
});

describe('rerankPatterns', () => {
  it('prefers examples used from a controller for endpoint questions', () => {
    const ranked = rerankPatterns(
      'rate limit an endpoint',
      [
        { id: 'history', score: 3.4 },
        { id: 'credential', score: 3.2 },
      ],
      new Map([
        ['history', ['src/history/history.service.ts']],
        ['credential', ['src/auth/auth.controller.ts']],
      ]),
    );
    expect(ranked.map((r) => r.id)).toEqual(['credential', 'history']);
  });
});

describe('testsFor', () => {
  const all = [
    'src/auth/token.service.ts',
    'src/auth/token.service.spec.ts',
    'src/auth/auth.controller.ts',
    'src/auth/__tests__/auth.controller.ts',
    'test/auth.e2e-spec.ts',
    'src/billing/invoice.ts',
  ];
  const importers = new Map([
    ['src/auth/token.service.ts', ['src/auth/auth.controller.ts']],
    ['src/auth/auth.controller.ts', ['test/auth.e2e-spec.ts']],
  ]);

  it('finds same-name tests, direct importers and tests one import away', () => {
    expect(testsFor(['src/auth/token.service.ts'], all, importers)).toEqual({
      direct: ['src/auth/token.service.spec.ts'],
      indirect: [
        { path: 'test/auth.e2e-spec.ts', via: 'src/auth/auth.controller.ts' },
      ],
      unknown: [],
    });
    expect(
      testsFor(['./src/auth/auth.controller.ts', 'src/new.ts'], all, importers),
    ).toEqual({
      direct: [
        'src/auth/__tests__/auth.controller.ts',
        'test/auth.e2e-spec.ts',
      ],
      indirect: [],
      unknown: ['src/new.ts'],
    });
    // e2e tests reach code over HTTP: matched by name (auth ↔ src/auth/).
    expect(
      testsFor(
        ['src/auth/session.ts'],
        [...all, 'src/auth/session.ts'],
        importers,
      ),
    ).toEqual({
      direct: [],
      indirect: [{ path: 'test/auth.e2e-spec.ts', via: 'name matches auth/' }],
      unknown: [],
    });
    expect(testsFor(['src/billing/invoice.ts'], all, importers)).toEqual({
      direct: [],
      indirect: [],
      unknown: [],
    });
  });
});

describe('findSymbols', () => {
  it('finds existing helpers by what they do, exact names first', () => {
    const byId = new Map(files.map((f) => [f.id, f.path]));
    expect(
      findSymbols('hash token', symbols, byId).map((s) => s.qualifiedName)[0],
    ).toBe('TokenService.hashToken');
    expect(
      findSymbols('rateLimit', symbols, byId).map((s) => s.qualifiedName)[0],
    ).toBe('rateLimit');
    expect(findSymbols('send email', symbols, byId)).toEqual([]);
  });
});

describe('uncoveredWords', () => {
  it('keeps the task words the quoted code does not speak to', () => {
    const keywords = tokenize(
      'add rate limiting to the refresh token endpoint',
    );
    const covered = new Set(
      tokenize(
        'AuthController.refresh async refresh(req, res) { const token = req.cookies[REFRESH_TOKEN_COOKIE]; }',
      ),
    );
    expect(uncoveredWords(keywords, covered)).toEqual(
      expect.arrayContaining(['rate', 'limit']),
    );
    expect(uncoveredWords(keywords, covered)).not.toContain('refresh');
    expect(uncoveredWords(keywords, covered)).not.toContain('token');
  });

  it('is empty when everything is covered', () => {
    expect(uncoveredWords(['refresh'], new Set(['refresh']))).toEqual([]);
  });
});

describe('new-task brief helpers', () => {
  it('keeps OAuth one word and short code words like PR', () => {
    expect(tokenize('OAuthService for the PR bot')).toEqual(
      expect.arrayContaining(['oauth', 'servic', 'pr', 'bot']),
    );
    expect(tokenize('OAuthService')).not.toContain('auth');
  });

  it('drops instruction filler and the "add a unit test" part', () => {
    const words = taskWords(
      "Make the PR bot skip pull requests labelled 'no-synapse', and add a unit test for it. Keep the change small, the same way as others.",
    );
    expect(words).toEqual(
      expect.arrayContaining(['pr', 'bot', 'skip', 'pull']),
    );
    for (const w of ['test', 'unit', 'keep', 'small', 'same', 'way'])
      expect(words).not.toContain(w);
  });

  it('spots setting tasks', () => {
    expect(isSettingTask('make the timeout configurable')).toBe(true);
    expect(isSettingTask('read OAUTH_ACCESS_TTL_SECONDS')).toBe(true);
    expect(isSettingTask('add rate limiting to refresh')).toBe(false);
  });

  it('finds the config type the planned files already use, by plan rank', () => {
    const auth = {
      name: 'AuthConfig',
      kind: 'INTERFACE',
      path: 'src/config/auth.config.ts',
    };
    const app = {
      name: 'AppConfig',
      kind: 'INTERFACE',
      path: 'src/config/app.config.ts',
    };
    expect(
      settingsHome(
        ['a/token.service.ts', 'a/oauth.service.ts'],
        [
          { from: 'a/oauth.service.ts', to: app },
          { from: 'a/token.service.ts', to: auth },
        ],
      ),
    ).toBe(auth);
    expect(settingsHome(['x.ts'], [])).toBeUndefined();
  });

  it('matches code named in the task, preferring the qualified name', () => {
    const symbols = [
      { id: '1', name: 'hashToken', qualifiedName: 'TokenService.hashToken' },
      { id: '2', name: 'hashToken', qualifiedName: 'hashToken' },
      { id: '3', name: 'digest', qualifiedName: 'digest' },
    ];
    expect([
      ...namedSymbols(
        'Rename TokenService.hashToken to TokenService.digest',
        symbols,
      ),
    ]).toEqual(['1']);
    expect([...namedSymbols('rename hashToken', symbols)].sort()).toEqual([
      '1',
      '2',
    ]);
  });

  it('lists the e2e test named after a planned folder before alphabetical ones', () => {
    const all = [
      'src/auth/token.service.ts',
      'src/oauth/oauth.service.ts',
      'test/auth.e2e-spec.ts',
      'test/oauth.e2e-spec.ts',
    ];
    const found = testsFor(
      ['src/oauth/oauth.service.ts', 'src/auth/token.service.ts'],
      all,
      new Map(),
    );
    expect(found.indirect[0].path).toBe('test/oauth.e2e-spec.ts');
  });
});

describe('word forms', () => {
  it('meets remove/removed/removing and revoke/revoked in one word', () => {
    expect(tokenize('removeMember')).toEqual(tokenize('removed member'));
    expect(tokenize('revoked')).toEqual(tokenize('revoke'));
  });
});

describe('triggerWords', () => {
  it('reads the leading "when …," clause', () => {
    expect(
      triggerWords(
        'When a member is removed from a workspace, revoke their apps',
      ),
    ).toEqual(tokenize('member removed workspace'));
    expect(triggerWords('add rate limiting to refresh')).toEqual([]);
  });
});

describe('testsFor on a shared file', () => {
  it("doesn't list every test that imports a widely used DTO", () => {
    const dto = 'src/workspaces/workspace.dto.ts';
    const tests = Array.from(
      { length: 8 },
      (_, i) => `test/area${i}.e2e-spec.ts`,
    );
    const all = [dto, 'src/workspaces/workspace.dto.spec.ts', ...tests];
    const found = testsFor([dto], all, new Map([[dto, tests]]));
    expect(found.direct).toEqual(['src/workspaces/workspace.dto.spec.ts']);
  });
});

describe('0046 brief quality', () => {
  const base = { decisions: [], importers: new Map(), deadCode: new Map() };
  const many = Array.from({ length: 30 }, (_, i) => ({
    id: `x${i}`,
    path: `apps/api/src/modules/other${i}/thing${i}.ts`,
  }));

  it('paths add their telling folder names, not "api"/"src" (no endpoint reorder)', () => {
    const plan = buildPlan({
      ...base,
      task: 'hide names used once in the map output',
      hints: ['apps/api/src/modules/mcp'],
      files: [
        { id: 'm1', path: 'apps/api/src/modules/mcp/repo-map.ts' },
        { id: 'm2', path: 'apps/api/src/modules/mcp/mcp.controller.ts' },
        ...many,
      ],
      symbols: [
        sym('a', 'm1', 'buildRepoMap', 1, 'FUNCTION'),
        sym('b', 'm2', 'McpController.handle', 1),
      ],
    });
    expect(plan.keywords).toContain('mcp');
    expect(plan.keywords).not.toContain('api');
    expect(plan.keywords).not.toContain('src');
    expect(plan.files[0].path).toBe('apps/api/src/modules/mcp/repo-map.ts');
    expect(plan.files[0].entry).toBeFalsy();
  });

  it('keeps a file named for the task, with its main function first', () => {
    const plan = buildPlan({
      ...base,
      task: 'reword the freshness footer when the scan count line is stale',
      hints: [],
      files: [
        { id: 'a', path: 'apps/api/src/modules/mcp/freshness.ts' },
        { id: 'b', path: 'apps/api/src/modules/mcp/tools.service.ts' },
        ...many,
      ],
      symbols: [
        sym('f0', 'a', 'MAX_LISTED', 1, 'VARIABLE'),
        sym('f1', 'a', 'freshnessNote', 1, 'FUNCTION'),
        sym('t1', 'b', 'ToolsService.countScanLines', 1),
        sym('t2', 'b', 'ToolsService.staleScanCount', 1),
        sym('t3', 'b', 'ToolsService.footerLine', 1),
      ],
    });
    const fresh = plan.files.find(
      (f) => f.path === 'apps/api/src/modules/mcp/freshness.ts',
    );
    expect(fresh?.namedFor).toBe(true);
    expect(fresh?.symbols[0].qualifiedName).toBe('freshnessNote');
  });

  it('a name with a filler word is not "named for" the task', () => {
    const plan = buildPlan({
      ...base,
      task: 'show what was found',
      hints: [],
      files: [{ id: 'n', path: 'apps/web/app/not-found.tsx' }, ...many],
      symbols: [sym('n1', 'n', 'NotFound', 1, 'FUNCTION')],
    });
    expect(plan.files.find((f) => f.namedFor)).toBeUndefined();
  });

  it('orders tests by the rank of the files they cover', () => {
    expect(
      orderTests(
        [
          'src/a/github.spec.ts',
          'src/mcp/freshness.spec.ts',
          'src/mcp/repo-map.spec.ts',
        ],
        ['src/mcp/repo-map.ts', 'src/mcp/freshness.ts'],
      ),
    ).toEqual([
      'src/mcp/repo-map.spec.ts',
      'src/mcp/freshness.spec.ts',
      'src/a/github.spec.ts',
    ]);
  });

  it('test commands follow package.json: runner and e2e script', () => {
    const pkg = {
      scripts: { 'test:e2e': 'jest --config ./test/jest-e2e.json' },
      devDependencies: { jest: '^30' },
    };
    expect(
      testCommands('apps/api', ['src/x.spec.ts', 'test/x.e2e-spec.ts'], pkg),
    ).toEqual([
      '- apps/api: npx jest src/x.spec.ts',
      '- apps/api (e2e, needs the test database): npm run test:e2e -- test/x.e2e-spec.ts',
    ]);
    expect(
      testCommands('web', ['a.test.ts'], { devDependencies: { vitest: '^3' } }),
    ).toEqual(['- web: npx vitest run a.test.ts']);
    expect(testCommands('', ['a.test.ts'], null)[0]).toContain(
      '(or: npx vitest run a.test.ts)',
    );
  });
});

describe('0047 full text, history and fusion', () => {
  const base = { decisions: [], importers: new Map(), deadCode: new Map() };
  const filler = Array.from({ length: 30 }, (_, i) => ({
    id: `z${i}`,
    path: `src/area${i}/thing${i}.ts`,
  }));
  const fillerSymbols = filler.map((f, i) =>
    sym(`zs${i}`, f.id, `Thing${i}.run`, 1),
  );

  it('finds a file whose comments say the task word its names do not', () => {
    const plan = buildPlan({
      ...base,
      task: 'a refund should downgrade the workspace',
      hints: [],
      files: [{ id: 'b', path: 'src/billing/billing.service.ts' }, ...filler],
      symbols: [
        {
          ...sym('w', 'b', 'BillingService.webhook', 2),
          words:
            'razorpay payment captured refund move the workspace back free',
        },
        ...fillerSymbols,
      ],
    });
    expect(plan.files[0]?.path).toBe('src/billing/billing.service.ts');
    expect(plan.files[0]?.symbols[0].qualifiedName).toBe(
      'BillingService.webhook',
    );
  });

  it('uses history only past 30 changes', () => {
    const change = {
      title: 'tune the cache sweep',
      paths: ['src/area3/thing3.ts'],
    };
    const run = (n: number) =>
      buildPlan({
        ...base,
        task: 'tune the cache sweep',
        hints: [],
        files: filler,
        symbols: fillerSymbols,
        history: Array.from({ length: n }, () => change),
      });
    expect(run(10).files.map((f) => f.path)).not.toContain(
      'src/area3/thing3.ts',
    );
    expect(run(31).files[0]?.path).toBe('src/area3/thing3.ts');
  });
});

describe('Python tests', () => {
  it('finds test_x.py next to x.py and runs it with pytest', () => {
    const found = testsFor(
      ['app/users.py'],
      [
        'app/users.py',
        'app/test_users.py',
        'app/tests/test_users.py',
        'app/x.ts',
      ],
      new Map(),
    );
    expect(found.direct).toEqual([
      'app/test_users.py',
      'app/tests/test_users.py',
    ]);
    expect(
      testCommands('backend', ['tests/test_users.py', 'src/a.spec.ts'], {
        devDependencies: { jest: '1' },
      }),
    ).toEqual([
      '- backend: python -m pytest tests/test_users.py',
      '- backend: npx jest src/a.spec.ts',
    ]);
    expect(
      orderTests(['b/test_y.py', 'a/test_x.py'], ['a/x.py', 'b/y.py']),
    ).toEqual(['a/test_x.py', 'b/test_y.py']);
  });
});

describe('buildPlan with example apps', () => {
  it("starts in the library's code, not in an example app's routes", () => {
    const exFiles = [
      { id: 'a', path: 'lib/application.js' },
      { id: 'b', path: 'lib/router/index.js' },
      { id: 'c', path: 'examples/mvc/index.js' },
      { id: 'd', path: 'examples/static-files/index.js' },
    ];
    const exSymbols = [
      {
        ...sym('a1', 'a', 'app.use', 4, 'FUNCTION'),
        words: 'middleware mount',
      },
      {
        ...sym('b1', 'b', 'Router', 6, 'FUNCTION'),
        words: 'route handler middleware',
      },
      {
        ...sym('c1', 'c', 'USE express.static', 0, 'FUNCTION'),
        name: 'USE express.static',
        words: 'middleware',
      },
      {
        ...sym('c2', 'c', 'GET /users', 0, 'FUNCTION'),
        name: 'GET /users',
        words: 'route endpoint',
      },
      {
        ...sym('d1', 'd', 'USE /static', 0, 'FUNCTION'),
        name: 'USE /static',
        words: 'route endpoint middleware',
      },
    ];
    const plan = buildPlan({
      task: 'Where is routing handled?',
      hints: [],
      files: exFiles,
      symbols: exSymbols,
      decisions: [],
      importers: new Map(),
      deadCode: new Map(),
    });
    expect(plan.files[0]?.path.startsWith('lib/')).toBe(true);
    expect(plan.files.find((f) => f.entry)?.path ?? '').not.toMatch(
      /^examples\//,
    );
  });
});

describe('ranking helpers', () => {
  it('names an index file after its folder', () => {
    expect(baseName('src/middleware/timeout/index.ts')).toBe('timeout');
    expect(baseName('lib/content-type-parser.js')).toBe('content-type-parser');
    expect(baseName('index.ts')).toBe('index');
  });

  it('ranks types, constants and platform adapters below the real code', () => {
    expect(sidePathWeight('src/types.ts')).toBe(0.5);
    expect(sidePathWeight('types/reply.d.ts')).toBe(0.5);
    expect(sidePathWeight('src/adapter/aws-lambda/handler.ts')).toBe(0.5);
    expect(
      sidePathWeight('adapters/cloudflare-workers/src/serve-static.ts'),
    ).toBe(0.5);
    expect(sidePathWeight('src/modules/auth/auth.constants.ts')).toBe(0.6);
    expect(sidePathWeight('src/middleware/cookie/index.ts')).toBe(1);
    expect(sidePathWeight('src/adapter.ts')).toBe(1);
  });

  it('treats snake_case names in a question as named code', () => {
    const syms = [
      { id: 'a', name: 'url_for', qualifiedName: 'url_for' },
      { id: 'b', name: 'url', qualifiedName: 'url' },
    ];
    expect([...namedSymbols('Where is url_for implemented?', syms)]).toEqual([
      'a',
    ]);
  });
});

describe('buildPlan with words that are Object.prototype names', () => {
  it('does not crash on "constructor" or "toString"', () => {
    expect(() =>
      buildPlan({
        task: 'fix the constructor toString valueOf hasOwnProperty bug',
        hints: [],
        files: [{ id: 'f1', path: 'src/app.ts' }],
        symbols: [],
        decisions: [],
        importers: new Map(),
        deadCode: new Map(),
      }),
    ).not.toThrow();
  });
});
