import { FindingConfidence, FindingType } from '@prisma/client';

import { buildGraph, type GraphFile } from '../graph/build-graph';
import { parseFile } from '../graph/parse-file';
import { ImportResolver } from '../graph/resolve-imports';
import { analyseCleanup, type FindingDraft } from './analyse';

function scan(
  sources: Record<string, string>,
  configs = new Map<string, string>(),
) {
  const files: GraphFile[] = Object.entries(sources).map(([path, src], i) => ({
    id: `f${i}`,
    path,
    analysis: parseFile(path, src),
  }));
  const resolver = new ImportResolver(new Set(Object.keys(sources)), configs);
  const graph = buildGraph(files, resolver);
  const findings = analyseCleanup({
    graph,
    files: files.map((f) => ({ id: f.id, path: f.path })),
    configs,
    resolver,
  });
  const name = (f: FindingDraft) =>
    graph.symbols.find((s) => s.id === f.symbolId)?.qualifiedName ??
    files.find((x) => x.id === f.fileId)?.path;
  return { findings, name };
}

const summary = (r: ReturnType<typeof scan>) =>
  r.findings.map((f) => `${f.type}/${f.confidence} ${r.name(f)}`).sort();

describe('analyseCleanup: dead code', () => {
  it('flags unused private code with HIGH confidence and unused exports with MEDIUM', () => {
    const r = scan({
      'src/main.ts': "import { used } from './lib';\nused();",
      'src/lib.ts': [
        'export function used() { return helper(); }',
        'function helper() { return 1; }',
        'function neverCalled() {}',
        'export function exportedButUnused() {}',
      ].join('\n'),
    });
    expect(summary(r)).toEqual([
      'DEAD_CODE/HIGH neverCalled',
      'DEAD_CODE/MEDIUM exportedButUnused',
    ]);
  });

  it('reports a file nothing imports once, instead of every symbol in it', () => {
    const r = scan({
      'src/main.ts': 'console.log(1);',
      'src/orphan.ts': 'export function a() {}\nexport function b() {}',
    });
    expect(summary(r)).toEqual(['DEAD_CODE/MEDIUM src/orphan.ts']);
  });

  it('marks code used only by tests as LOW', () => {
    const r = scan({
      'src/main.ts': "import { a } from './lib';\na();",
      'src/lib.ts': 'export function a() {}\nexport function onlyTested() {}',
      'src/lib.spec.ts':
        "import { onlyTested } from './lib';\ndescribe('x', () => onlyTested());",
    });
    expect(summary(r)).toEqual(['DEAD_CODE/LOW onlyTested']);
  });

  it('never flags framework conventions: Next.js pages, decorators, lifecycle methods', () => {
    const r = scan({
      'app/dashboard/page.tsx':
        'export default function Page() { return null; }\nexport const metadata = {};',
      'src/main.ts':
        "import { UsersController } from './users.controller';\nexport const c = UsersController;",
      'src/users.controller.ts': [
        "@Controller('users')",
        'export class UsersController {',
        '  @Get() list() {}',
        '  onModuleInit() {}',
        '}',
      ].join('\n'),
      'next.config.ts': 'export default {};',
    });
    expect(r.findings).toEqual([]);
  });

  it('treats what a package publishes through its barrel as public API', () => {
    const r = scan(
      {
        'packages/kit/src/index.ts': "export * from './button';",
        'packages/kit/src/button.ts': 'export function Button() {}',
      },
      new Map([
        [
          'packages/kit/package.json',
          '{ "name": "@acme/kit", "main": "./src/index.ts" }',
        ],
      ]),
    );
    expect(r.findings).toEqual([]);
  });

  it('treats exports and public methods of a published library as API', () => {
    const lib = {
      'packages/sdk/src/store.ts': [
        'export class Store {',
        '  find() {}',
        '  private helper() {}',
        '}',
      ].join('\n'),
      'packages/sdk/src/config.ts': 'export const systemConfig = {};',
    };
    const published = scan(
      lib,
      new Map([
        [
          'packages/sdk/package.json',
          '{ "name": "sdk", "exports": { "./store": "./dist/store.js" } }',
        ],
      ]),
    );
    expect(summary(published)).toEqual(['DEAD_CODE/HIGH Store.helper']);

    const privatePkg = scan(
      lib,
      new Map([
        [
          'packages/sdk/package.json',
          '{ "name": "sdk", "private": true, "main": "./dist/index.js" }',
        ],
      ]),
    );
    expect(summary(privatePkg)).toEqual([
      'DEAD_CODE/MEDIUM packages/sdk/src/config.ts',
      'DEAD_CODE/MEDIUM packages/sdk/src/store.ts',
    ]);
  });

  it('treats files npm scripts run as entry points', () => {
    const r = scan(
      {
        'backend/src/temporal/worker.ts':
          'export async function run() {}\nrun();',
        'backend/src/server.ts':
          "app.get('/health', (_req, res) => res.json({}));",
      },
      new Map([
        [
          'backend/package.json',
          '{ "scripts": { "worker": "tsx src/temporal/worker.ts", "start": "node dist/server.js" } }',
        ],
      ]),
    );
    expect(r.findings).toEqual([]);
  });

  it('flags a never-called private method but only LOW for public ones', () => {
    const r = scan({
      'src/main.ts': "import { Svc } from './svc';\nnew Svc().run();",
      'src/svc.ts': [
        'export class Svc {',
        '  run() {}',
        '  private unused() {}',
        '  maybeDynamic() {}',
        '}',
      ].join('\n'),
    });
    expect(summary(r)).toEqual([
      'DEAD_CODE/HIGH Svc.unused',
      'DEAD_CODE/LOW Svc.maybeDynamic',
    ]);
  });
});

describe('analyseCleanup: duplicates and API calls', () => {
  const longFn = (
    name: string,
    call: string,
  ) => `export function ${name}(items: number[]) {
    const out: number[] = [];
    for (const item of items) {
      if (item > 10) { out.push(item * 2); } else if (item > 5) { out.push(item + 1); } else { out.push(0); }
    }
    return ${call}(out.filter((x) => x > 0).map((x) => x / 2));
  }`;

  it('finds exact duplicates with renamed variables', () => {
    const r = scan({
      'src/main.ts':
        "import { a } from './a';\nimport { b } from './b';\na([]);\nb([]);",
      'src/a.ts': longFn('a', 'summarise'),
      'src/b.ts': longFn('b', 'summarise').replace(/item/g, 'value'),
    });
    const dup = r.findings.find((f) => f.type === FindingType.DUPLICATE);
    expect(dup).toMatchObject({
      confidence: FindingConfidence.HIGH,
      similarity: 1,
    });
    expect(r.name(dup as FindingDraft)).toBe('b');
  });

  it('ignores copies in versioned migration scripts', () => {
    // pangolin: server/setup/scriptsPg/1.13.0.ts and 1.19.0.ts.
    const r = scan({
      'server/setup/1.13.0.ts': longFn('generateName', 'summarise'),
      'server/setup/1.19.0.ts': longFn('generateName', 'summarise'),
    });
    expect(r.findings.filter((f) => f.type === FindingType.DUPLICATE)).toEqual(
      [],
    );
  });

  it('same shape with different field names or values is MEDIUM "similar structure", not HIGH', () => {
    // hoppscotch: updateUserLastActiveOn vs updateUserLastLoggedOn.
    const update = (name: string, field: string, status: string) =>
      `export async function ${name}(userUid: string) {
        const user = await prisma.user.update({
          where: { uid: userUid },
          data: { ${field}: new Date(), status: '${status}' },
        });
        if (!user) { throw new Error('user not found: ' + userUid); }
        return { ok: true, uid: user.uid, at: Date.now() };
      }`;
    const r = scan({
      'src/main.ts':
        "import { a } from './a';\nimport { b } from './b';\na('x');\nb('x');",
      'src/a.ts': update('updateUserLastActiveOn', 'lastActiveOn', 'active'),
      'src/b.ts': update('updateUserLastLoggedOn', 'lastLoggedOn', 'active'),
    });
    const dup = r.findings.find((f) => f.type === FindingType.DUPLICATE);
    expect(dup).toMatchObject({
      confidence: FindingConfidence.MEDIUM,
      similarity: 1,
      details: expect.objectContaining({
        reason: 'similar_structure',
      }) as unknown,
    });
    expect(dup?.message).toContain('similar structure');

    // A different literal alone is enough too.
    const lit = scan({
      'src/main.ts':
        "import { a } from './a';\nimport { b } from './b';\na('x');\nb('x');",
      'src/a.ts': update('a', 'lastActiveOn', 'active'),
      'src/b.ts': update('b', 'lastActiveOn', 'idle'),
    });
    expect(
      lit.findings.find((f) => f.type === FindingType.DUPLICATE)?.confidence,
    ).toBe(FindingConfidence.MEDIUM);

    // The same body under another name (and renamed locals) stays HIGH.
    const copy = scan({
      'src/main.ts':
        "import { a } from './a';\nimport { b } from './b';\na('x');\nb('x');",
      'src/a.ts': update('touchUser', 'lastActiveOn', 'active'),
      // Rename the local only: not prisma.user, not the 'user not found' text.
      'src/b.ts': update('markUserActive', 'lastActiveOn', 'active')
        .replace('const user', 'const row')
        .replace('!user', '!row')
        .replace('user.uid', 'row.uid'),
    });
    expect(
      copy.findings.find((f) => f.type === FindingType.DUPLICATE)?.confidence,
    ).toBe(FindingConfidence.HIGH);
  });

  it('this.method.bind(this) counts as a use of the method', () => {
    const r = scan({
      'src/main.ts':
        "import { Server } from './server';\nnew Server().start();",
      'src/server.ts': `export class Server {
        start() { process.on('SIGTERM', this.stop.bind(this)); setTimeout(this.tick.call(this), 1); }
        private stop() { return 1; }
        private tick() { return 2; }
        private unused() { return 3; }
      }`,
    });
    const dead = r.findings
      .filter((f) => f.type === FindingType.DEAD_CODE)
      .map((f) => r.name(f));
    expect(dead).toEqual(['Server.unused']);
  });

  it('reports database calls inside loops', () => {
    const r = scan({
      'src/main.ts': "import { load } from './load';\nload([]);",
      'src/load.ts':
        'export async function load(ids: string[]) { for (const id of ids) await prisma.user.findUnique({ where: { id } }); }',
    });
    expect(r.findings).toEqual([
      expect.objectContaining({
        type: FindingType.API_CALL,
        confidence: FindingConfidence.MEDIUM,
        details: expect.objectContaining({
          callee: 'prisma.user.findUnique',
        }) as unknown,
      }),
    ]);
  });
});
