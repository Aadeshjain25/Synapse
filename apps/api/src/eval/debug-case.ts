import { buildPlan } from '../modules/mcp/plan';
import { historyAt, snapshotAt } from './engine';
import { commits } from './git-snapshot';
import { toCase } from './cases';
const [dir, idx] = [process.argv[2], Number(process.argv[3] ?? 0)];
const cs = commits(dir, 'HEAD', 3000)
  .map((c) => toCase('x', c))
  .filter(Boolean);
const c = cs[idx]!;
const snap = snapshotAt(dir, c.parent);
const plan = buildPlan({
  task: c.task,
  hints: [],
  files: snap.files,
  symbols: snap.symbols,
  decisions: [],
  importers: snap.importers,
  deadCode: new Map(),
  history: historyAt(dir, c.parent),
  limit: 10,
});
console.log(c.task, '\nwant', c.expected);
for (const f of plan.files.slice(0, 6))
  console.log(
    f.score.toFixed(2),
    f.path,
    f.matched.join(','),
    'cov',
    f.coverage,
    f.namedFor ? 'named' : '',
  );
