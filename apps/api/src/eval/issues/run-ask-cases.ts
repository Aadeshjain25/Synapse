/**
 * Ask's engine on closed bug reports, scored against the files the linked
 * fix PR changed. The graph is built once at the clone's HEAD (fixes already
 * merged, so this is an easier setting than the live bug), no LLM.
 *
 *   pnpm --filter api exec ts-node --transpile-only src/eval/issues/run-ask-cases.ts <clone> <cases.json>
 *
 * cases.json: { "<issue>": { title, body, files: string[] } }
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildPlan } from '../../modules/mcp/plan';
import { historyAt, snapshotAt } from '../engine';
import { questionOf } from './run-issues';

const [dirArg, casesArg] = process.argv.slice(2).filter((a) => a !== '--');
const dir = resolve(dirArg);
const cases = JSON.parse(readFileSync(resolve(casesArg), 'utf8')) as Record<
  string,
  { title: string; body: string; files: string[] }
>;
const snap = snapshotAt(dir, 'HEAD');
const history = historyAt(dir, 'HEAD');
const existing = new Set(snap.files.map((f) => f.path));
let n = 0;
const at = { 1: 0, 3: 0, 5: 0 };
const rows: string[] = [];
for (const [issue, c] of Object.entries(cases)) {
  const fixed = c.files.filter((p) => existing.has(p));
  if (!fixed.length) continue;
  n++;
  const plan = buildPlan({
    task: questionOf(c),
    hints: [],
    files: snap.files,
    symbols: snap.symbols,
    decisions: [],
    importers: snap.importers,
    deadCode: new Map(),
    history,
    limit: 10,
  });
  const ranked = plan.files.map((f) => f.path);
  const rank = ranked.findIndex((p) => fixed.includes(p));
  for (const k of [1, 3, 5] as const) if (rank >= 0 && rank < k) at[k]++;
  rows.push(
    `#${issue} ${rank >= 0 ? `@${rank + 1}` : 'miss'}  top: ${ranked[0] ?? '-'}  fix: ${fixed[0]}`,
  );
}
console.log(rows.join('\n'));
const pct = (x: number) => `${((100 * x) / Math.max(1, n)).toFixed(1)}%`;
console.log(
  `\n${n} bug reports  file@1 ${pct(at[1])}  file@3 ${pct(at[3])}  file@5 ${pct(at[5])}`,
);
