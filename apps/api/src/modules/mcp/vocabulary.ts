import { areaOf } from '../pr-bot/pr-analysis';
import { isTestPath } from '../scans/pipeline/cleanup/paths';

/** Room for the vocabulary in the agent's context: about 1,200 tokens. */
const MAX_CHARS = 4800;
const NAMED_KINDS = new Set([
  'FUNCTION',
  'METHOD',
  'CLASS',
  'VARIABLE',
  'INTERFACE',
  'TYPE',
  'ENUM',
]);

/**
 * A short list of a repository's real names (its areas and most-used
 * functions, classes and constants), sent to the agent when it connects. The
 * agent's own model then translates a task into these names when it calls
 * plan_change ("rate limiting" → CREDENTIAL_LIMIT, AuthController.refresh):
 * semantic understanding at no cost to Synapse.
 */
export function buildVocabulary(
  repoName: string,
  files: { id: string; path: string }[],
  symbols: {
    fileId: string;
    qualifiedName: string;
    kind: string;
    exported: boolean;
    usedBy: number;
  }[],
): string {
  const pathById = new Map(files.map((f) => [f.id, f.path]));
  const areaCounts = new Map<string, number>();
  for (const f of files) {
    if (isTestPath(f.path)) continue;
    const area = areaOf(f.path);
    areaCounts.set(area, (areaCounts.get(area) ?? 0) + 1);
  }
  const areas = [...areaCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 30)
    .map(([a]) => a);
  const header = [
    `## Vocabulary of ${repoName}`,
    'Real names in this repository. When you call plan_change, put the ones your task is about in `targets` and the code words for it in `terms` (for "rate limiting" in a repo that says throttle: terms ["throttle"]).',
    `Areas: ${areas.join(', ')}`,
    'Most-used names: ',
  ].join('\n');
  const seen = new Set<string>();
  const names: string[] = [];
  let used = header.length;
  const ranked = symbols
    .filter(
      (s) =>
        NAMED_KINDS.has(s.kind) &&
        (s.exported || s.kind === 'METHOD') &&
        s.usedBy > 0,
    )
    .filter((s) => !isTestPath(pathById.get(s.fileId) ?? ''))
    .sort(
      (a, b) =>
        b.usedBy - a.usedBy || a.qualifiedName.localeCompare(b.qualifiedName),
    );
  for (const s of ranked) {
    if (seen.has(s.qualifiedName)) continue;
    if (used + s.qualifiedName.length + 2 > MAX_CHARS) break;
    seen.add(s.qualifiedName);
    names.push(s.qualifiedName);
    used += s.qualifiedName.length + 2;
  }
  return `${header}${names.join(', ')}`;
}
