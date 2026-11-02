import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../../../core/database/prisma.service';
import { buildGraph, type GraphFile } from './graph/build-graph';
import { parseFile } from './graph/parse-file';
import { ImportResolver } from './graph/resolve-imports';
import { PARSED_LANGUAGES } from './languages';
import type { ScanContext, ScanStep } from './scan-context';

const BATCH = 1_000;
/** Files parsed between pauses that let the server answer other requests. */
const YIELD_EVERY = 20;
/**
 * Parsing is CPU-bound and synchronous: on a small server a big repo would
 * block everything (health checks time out and the host restarts us
 * mid-scan). A pause every few files keeps the API responsive.
 */
export const yieldToEventLoop = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Step 2: parse TypeScript, JavaScript and Python into the code graph: declarations
 * (`code_symbols`), who-calls/references-whom (`symbol_edges`) and file
 * imports (`file_imports`). Deterministic: every location comes from the AST.
 */
@Injectable()
export class ParseGraphStep implements ScanStep {
  readonly name = 'parse';
  private readonly logger = new Logger(ParseGraphStep.name);

  constructor(private readonly prisma: PrismaService) {}

  async run(context: ScanContext): Promise<void> {
    const sources = (context.files ?? []).filter((f) =>
      PARSED_LANGUAGES.has(f.language),
    );
    const parsed: GraphFile[] = [];
    let parseErrors = 0;

    for (const [i, file] of sources.entries()) {
      if (i > 0 && i % YIELD_EVERY === 0) await yieldToEventLoop();
      try {
        const analysis = parseFile(file.path, file.content);
        if (analysis.hadErrors) parseErrors++;
        parsed.push({ id: file.id, path: file.path, analysis });
      } catch (error) {
        parseErrors++;
        this.logger.warn(
          `scan ${context.scan.id}: couldn't parse ${file.path}: ${(error as Error).message}`,
        );
      }
    }
    // Contents are no longer needed: free the memory before building the graph.
    for (const file of context.files ?? []) file.content = '';

    const resolver = new ImportResolver(
      new Set((context.files ?? []).map((f) => f.path)),
      context.configs ?? new Map<string, string>(),
    );
    await yieldToEventLoop();
    const graph = buildGraph(parsed, resolver);
    await yieldToEventLoop();
    context.graph = graph;

    const scanId = context.scan.id;
    for (let i = 0; i < graph.symbols.length; i += BATCH) {
      await this.prisma.codeSymbol.createMany({
        data: graph.symbols.slice(i, i + BATCH).map((s) => ({
          id: s.id,
          scanId,
          fileId: s.fileId,
          name: s.name.slice(0, 500),
          qualifiedName: s.qualifiedName.slice(0, 1000),
          kind: s.kind,
          startLine: s.startLine,
          endLine: s.endLine,
          exported: s.exported,
          fingerprint: s.fingerprint ?? null,
          tokenCount: s.tokenCount ?? null,
          words: s.words ?? null,
        })),
      });
    }
    for (let i = 0; i < graph.edges.length; i += BATCH) {
      await this.prisma.symbolEdge.createMany({
        data: graph.edges.slice(i, i + BATCH).map((e) => ({
          id: randomUUID(),
          scanId,
          fromSymbolId: e.fromSymbolId,
          toSymbolId: e.toSymbolId,
          kind: e.kind,
          line: e.line,
        })),
        skipDuplicates: true,
      });
    }
    for (let i = 0; i < graph.imports.length; i += BATCH) {
      await this.prisma.fileImport.createMany({
        data: graph.imports.slice(i, i + BATCH).map((imp) => ({
          id: randomUUID(),
          scanId,
          fromFileId: imp.fromFileId,
          toFileId: imp.toFileId,
          specifier: imp.specifier.slice(0, 1000),
          line: imp.line,
        })),
        skipDuplicates: true,
      });
    }

    context.stats.parsedFiles = parsed.length;
    context.stats.parseErrors = parseErrors;
    context.stats.symbols = graph.symbols.length;
    context.stats.edges = graph.edges.length;
    context.stats.imports = graph.imports.length;
  }
}
