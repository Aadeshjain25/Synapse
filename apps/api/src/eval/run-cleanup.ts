/**
 * The Cleanup scan on a local clone, exactly as a scan runs it (no
 * database): counts by type and confidence, then the HIGH duplicates and
 * dead code, to check precision on a real repository.
 *
 *   pnpm --filter api eval:cleanup -- <path-to-clone> [--list]
 */
import { randomUUID } from 'node:crypto';

import { analyseCleanup } from '../modules/scans/pipeline/cleanup/analyse';
import {
  buildGraph,
  type GraphFile,
} from '../modules/scans/pipeline/graph/build-graph';
import { parseFile } from '../modules/scans/pipeline/graph/parse-file';
import { ImportResolver } from '../modules/scans/pipeline/graph/resolve-imports';
import {
  isSkippedPath,
  languageOf,
  PARSED_LANGUAGES,
} from '../modules/scans/pipeline/languages';
import { repoArgs } from './args';
import { listFiles, readFiles } from './git-snapshot';

const CONFIG_FILES = new Set([
  'tsconfig.json',
  'jsconfig.json',
  'package.json',
]);

export function cleanupOf(dir: string) {
  const all = listFiles(dir, 'HEAD').filter((p) => !isSkippedPath(p));
  const sources = all.filter((p) => {
    const lang = languageOf(p);
    return !!lang && PARSED_LANGUAGES.has(lang);
  });
  const configPaths = all.filter((p) =>
    CONFIG_FILES.has(p.slice(p.lastIndexOf('/') + 1)),
  );
  const contents = readFiles(dir, 'HEAD', [...sources, ...configPaths]);
  const configs = new Map<string, string>();
  for (const p of configPaths) {
    const text = contents.get(p);
    if (text !== undefined) configs.set(p, text);
  }
  const parsed: GraphFile[] = [];
  const files: { id: string; path: string }[] = [];
  for (const path of sources) {
    const text = contents.get(path);
    if (text === undefined) continue;
    const id = randomUUID();
    files.push({ id, path });
    try {
      parsed.push({ id, path, analysis: parseFile(path, text) });
    } catch {
      // Unparseable file: still listed, like a scan.
    }
  }
  const resolver = new ImportResolver(new Set(all), configs);
  const graph = buildGraph(parsed, resolver);
  const findings = analyseCleanup({ graph, files, configs, resolver });
  const names = new Map(graph.symbols.map((s) => [s.id, s.qualifiedName]));
  return { findings, names };
}

function main(): void {
  const [dir] = repoArgs(process.argv.slice(2), ['--list']);
  if (!dir) {
    console.error('usage: eval:cleanup -- <path-to-clone> [--list]');
    process.exit(1);
  }
  const { findings, names } = cleanupOf(dir);
  const counts = new Map<string, number>();
  for (const f of findings) {
    const key = `${f.type} ${f.confidence}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [key, n] of [...counts].sort()) console.log(`${key}: ${n}`);
  if (!process.argv.includes('--list')) return;
  for (const f of findings.filter(
    (x) => x.confidence === 'HIGH' && x.type !== 'API_CALL',
  )) {
    const a = f.symbolId ? names.get(f.symbolId) : f.details.path;
    const b = f.relatedSymbolId ? ` ~ ${names.get(f.relatedSymbolId)}` : '';
    console.log(`${f.type} ${a}${b}  (${f.details.path}:${f.details.line})`);
  }
}

if (require.main === module) main();
