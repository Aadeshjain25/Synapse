import { Injectable } from '@nestjs/common';
import { FindingType } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../../../core/database/prisma.service';
import { analyseCleanup } from './cleanup/analyse';
import { yieldToEventLoop } from './parse-graph.step';
import { ImportResolver } from './graph/resolve-imports';
import type { ScanContext, ScanStep } from './scan-context';

const BATCH = 1_000;

/**
 * Step 3: the cleanup scan. Dead code, duplicated functions and wasteful
 * API/database calls, stored in `findings` with a confidence each.
 */
@Injectable()
export class CleanupStep implements ScanStep {
  readonly name = 'cleanup';

  constructor(private readonly prisma: PrismaService) {}

  async run(context: ScanContext): Promise<void> {
    const graph = context.graph;
    if (!graph) return;
    const files = (context.files ?? []).map((f) => ({
      id: f.id,
      path: f.path,
    }));
    const configs = context.configs ?? new Map<string, string>();
    await yieldToEventLoop();
    const findings = analyseCleanup({
      graph,
      files,
      configs,
      resolver: new ImportResolver(new Set(files.map((f) => f.path)), configs),
    });

    for (let i = 0; i < findings.length; i += BATCH) {
      await this.prisma.finding.createMany({
        data: findings.slice(i, i + BATCH).map((f) => ({
          id: randomUUID(),
          scanId: context.scan.id,
          type: f.type,
          confidence: f.confidence,
          fileId: f.fileId ?? null,
          symbolId: f.symbolId ?? null,
          relatedSymbolId: f.relatedSymbolId ?? null,
          similarity: f.similarity ?? null,
          message: f.message.slice(0, 2000),
          details: f.details,
        })),
      });
    }

    const count = (type: FindingType) =>
      findings.filter((f) => f.type === type).length;
    context.stats.findings = findings.length;
    context.stats.deadCode = count(FindingType.DEAD_CODE);
    context.stats.duplicates = count(FindingType.DUPLICATE);
    context.stats.apiCalls = count(FindingType.API_CALL);
  }
}
