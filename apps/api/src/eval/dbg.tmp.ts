import { readFileSync } from 'node:fs';
import { buildPlan } from '../modules/mcp/plan';
import { historyAt, snapshotAt } from './engine';
import { questionOf } from './issues/run-issues';
const c = JSON.parse(readFileSync('/mnt/user-data/uploads/Downloads/hopp-bug-cases.json','utf8'))[process.argv[2]];
const snap = snapshotAt('/tmp/claude-0/hopp','HEAD');
const plan:any = buildPlan({ task: questionOf(c), hints: [], files: snap.files, symbols: snap.symbols, decisions: [], importers: snap.importers, deadCode: new Map(), history: historyAt('/tmp/claude-0/hopp','HEAD'), limit: 10, debug: true } as any);
console.log(questionOf(c).slice(0,300));
console.log(JSON.stringify(plan.lists).slice(0,1500));
console.log(JSON.stringify(Object.keys(plan)));

console.log(plan.files.slice(0,5).map((f:any)=>f.path+' '+f.score));
