import type { PrismaService } from '../../core/database/prisma.service';
import type { LineRange } from '../history/patch';
import {
  isConfigPath,
  isConventionalEntry,
  isTestPath,
} from '../scans/pipeline/cleanup/paths';
import type { FileAnalysis } from '../scans/pipeline/graph/types';
import { overlaps, type Flag } from './pr-analysis';

/** Functions smaller than this are too generic to call duplicates. */
export const MIN_DUPLICATE_TOKENS = 30;

/** A changed file, parsed, with the line ranges the change touched. */
export interface ParsedChange {
  path: string;
  ranges: LineRange[];
  analysis: FileAnalysis;
}

/**
 * Checks what a change adds, against the latest scan: functions identical to
 * existing ones, network/database calls inside loops, and new exports
 * nothing uses. Shared by the PR bot and the MCP check_change tool.
 */
export async function changedCodeFlags(
  prisma: PrismaService,
  scanId: string,
  parsed: ParsedChange[],
): Promise<Flag[]> {
  parsed.sort((a, b) => a.path.localeCompare(b.path));

  const flags: Flag[] = [];
  const short = (path: string) => path.slice(path.lastIndexOf('/') + 1);

  // Duplicates: a changed function whose normalised body matches an existing one.
  const changedFns = parsed.flatMap((p) =>
    p.analysis.symbols
      .filter(
        (sym) =>
          sym.fingerprint &&
          (sym.tokenCount ?? 0) >= MIN_DUPLICATE_TOKENS &&
          overlaps(p.ranges, sym.startLine, sym.endLine),
      )
      .map((sym) => ({ path: p.path, sym })),
  );
  if (changedFns.length) {
    const twins = await prisma.codeSymbol.findMany({
      where: {
        scanId,
        fingerprint: {
          in: changedFns.map((c) => c.sym.fingerprint as string),
        },
      },
      select: {
        qualifiedName: true,
        fingerprint: true,
        startLine: true,
        file: { select: { path: true } },
      },
      take: 200,
    });
    for (const { path, sym } of changedFns) {
      const twin = twins.find(
        (t) =>
          t.fingerprint === sym.fingerprint &&
          !(t.file.path === path && t.qualifiedName === sym.qualifiedName),
      );
      if (!twin) continue;
      flags.push({
        kind: 'duplicate',
        path,
        line: sym.startLine,
        message: `\`${sym.qualifiedName}\` (${short(path)}:${sym.startLine}) looks identical to existing \`${twin.qualifiedName}\` in \`${short(twin.file.path)}:${twin.startLine}\`: reuse it?`,
      });
      if (flags.length >= 5) break;
    }
  }

  // N+1: network/database calls inside loops in the changed code.
  for (const p of parsed) {
    for (const call of p.analysis.apiCalls) {
      if (call.kind !== 'loop' || !overlaps(p.ranges, call.line, call.line))
        continue;
      const owner = p.analysis.symbols[call.symbol];
      flags.push({
        kind: 'n_plus_one',
        path: p.path,
        line: call.line,
        message: `\`${call.callee}()\` runs once per item inside a loop${owner ? ` in \`${owner.qualifiedName}\`` : ''} (${short(p.path)}:${call.line}): batch it or fetch once outside the loop`,
      });
    }
  }

  // New exports that nothing in the PR (or the repo before it) uses.
  const newExports = parsed.flatMap((p) =>
    isTestPath(p.path) || isConfigPath(p.path) || isConventionalEntry(p.path)
      ? []
      : p.analysis.symbols
          .filter(
            (sym) =>
              sym.exported &&
              !sym.isDefault &&
              !sym.className &&
              sym.decorators.length === 0 &&
              overlaps(p.ranges, sym.startLine, sym.startLine),
          )
          .map((sym) => ({ path: p.path, sym })),
  );
  if (newExports.length) {
    const known = await prisma.codeSymbol.findMany({
      where: { scanId, name: { in: newExports.map((n) => n.sym.name) } },
      select: { name: true },
    });
    const existed = new Set(known.map((k) => k.name));
    let unused = 0;
    for (const { path, sym } of newExports) {
      if (existed.has(sym.name)) continue;
      const usedElsewhere = parsed.some(
        (p) =>
          p.path !== path &&
          p.analysis.imports.some((i) =>
            i.bindings.some((b) => b.imported === sym.name),
          ),
      );
      const usedHere = parsed
        .find((p) => p.path === path)
        ?.analysis.references.some(
          (r) => r.target.type === 'name' && r.target.name === sym.name,
        );
      const duplicate = flags.some(
        (f) =>
          f.kind === 'duplicate' && f.path === path && f.line === sym.startLine,
      );
      if (usedElsewhere || usedHere || duplicate) continue;
      flags.push({
        kind: 'unused_export',
        path,
        line: sym.startLine,
        message: `\`${sym.name}\` (${short(path)}:${sym.startLine}) is new and exported, but nothing uses it yet`,
      });
      if (++unused >= 3) break;
    }
  }
  return flags;
}
