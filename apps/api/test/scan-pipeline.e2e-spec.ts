import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import { countLoc } from '../src/modules/scans/pipeline/archive';
import { ParseGraphStep } from '../src/modules/scans/pipeline/parse-graph.step';
import type { ScanContext } from '../src/modules/scans/pipeline/scan-context';
import { createTestApp } from './utils/create-test-app';

/**
 * Runs the scan pipeline steps after "fetch" on an in-memory mini repository
 * and checks what lands in Postgres. (Fetching from GitHub is unit-tested.)
 */
describe('Scan pipeline → database (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let context: ScanContext;

  const sources: Record<string, string> = {
    'src/users.service.ts': [
      'export class UsersService {',
      '  find() { return format(); }',
      '}',
      'function format() { return 1; }',
    ].join('\n'),
    'src/users.controller.ts': [
      "import { UsersService } from './users.service';",
      'export class UsersController {',
      '  constructor(private readonly users: UsersService) {}',
      '  list() { return this.users.find(); }',
      '}',
    ].join('\n'),
    'src/main.ts':
      "import { UsersController } from './users.controller';\nnew UsersController(null as never);",
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);

    const workspace = await prisma.workspace.create({
      data: {
        name: 'Pipeline test',
        slug: `pipeline-${randomUUID().slice(0, 8)}`,
      },
    });
    workspaceId = workspace.id;
    const repository = await prisma.repository.create({
      data: {
        workspaceId,
        githubRepoId: randomUUID(),
        owner: 'acme',
        name: 'pipeline',
        fullName: 'acme/pipeline',
        defaultBranch: 'main',
        visibility: 'PRIVATE',
      },
      include: { installation: true },
    });
    const scan = await prisma.scan.create({
      data: { repositoryId: repository.id, status: 'RUNNING', branch: 'main' },
    });

    const files = Object.entries(sources).map(([path, content]) => ({
      id: randomUUID(),
      path,
      language: 'typescript',
      content,
      loc: countLoc(content),
      sizeBytes: content.length,
      contentHash: 'x'.repeat(64),
    }));
    await prisma.sourceFile.createMany({
      data: files.map((f) => ({
        id: f.id,
        scanId: scan.id,
        path: f.path,
        language: f.language,
        loc: f.loc,
        sizeBytes: f.sizeBytes,
        contentHash: f.contentHash,
      })),
    });
    context = { scan, repository, stats: {}, files, configs: new Map() };
  });

  afterAll(async () => {
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await app.close();
  });

  it('parse step stores symbols, edges and imports', async () => {
    await app.get(ParseGraphStep).run(context);

    const scanId = context.scan.id;
    const symbols = await prisma.codeSymbol.findMany({ where: { scanId } });
    expect(symbols.map((s) => s.qualifiedName).sort()).toEqual([
      'UsersController',
      'UsersController.list',
      'UsersService',
      'UsersService.find',
      'format',
    ]);

    const list = symbols.find(
      (s) => s.qualifiedName === 'UsersController.list',
    );
    const find = symbols.find((s) => s.qualifiedName === 'UsersService.find');
    const call = await prisma.symbolEdge.findFirst({
      where: { fromSymbolId: list?.id, toSymbolId: find?.id },
    });
    expect(call?.kind).toBe('CALLS');

    expect(await prisma.fileImport.count({ where: { scanId } })).toBe(2);
    expect(context.stats).toMatchObject({
      parsedFiles: 3,
      symbols: 5,
      imports: 2,
    });
  });

  it('deleting the repository cascades to the whole graph', async () => {
    const scanId = context.scan.id;
    await prisma.repository.delete({ where: { id: context.repository.id } });
    expect(await prisma.codeSymbol.count({ where: { scanId } })).toBe(0);
    expect(await prisma.symbolEdge.count({ where: { scanId } })).toBe(0);
  });
});
