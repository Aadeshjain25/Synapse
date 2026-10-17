import { INestApplication } from '@nestjs/common';
import type { Repository } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { App } from 'supertest/types';

import { PrismaService } from '../../src/core/database/prisma.service';
import { countLoc } from '../../src/modules/scans/pipeline/archive';
import { CleanupStep } from '../../src/modules/scans/pipeline/cleanup.step';
import { ParseGraphStep } from '../../src/modules/scans/pipeline/parse-graph.step';

/**
 * Runs the real parse + cleanup steps over in-memory source files and marks
 * the scan SUCCEEDED, so tests get a genuine code graph without GitHub.
 */
export async function scanMiniRepo(
  app: INestApplication<App>,
  repository: Repository,
  sources: Record<string, string>,
  commitSha = 'c'.repeat(40),
) {
  const prisma = app.get(PrismaService);
  const scan = await prisma.scan.create({
    data: {
      repositoryId: repository.id,
      status: 'RUNNING',
      branch: repository.defaultBranch,
      commitSha,
    },
  });
  const files = Object.entries(sources).map(([path, content]) => ({
    id: randomUUID(),
    path,
    language: 'typescript',
    content,
    loc: countLoc(content),
    sizeBytes: content.length,
    contentHash: '0'.repeat(64),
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
  const context = {
    scan,
    repository: { ...repository, installation: null },
    stats: {},
    files,
    configs: new Map<string, string>(),
  };
  await app.get(ParseGraphStep).run(context);
  await app.get(CleanupStep).run(context);
  return prisma.scan.update({
    where: { id: scan.id },
    data: { status: 'SUCCEEDED', finishedAt: new Date(), stats: context.stats },
  });
}
