#!/usr/bin/env node
/**
 * Measures what Synapse saves an AI agent: runs the same tasks through
 * Claude Code with and without the Synapse MCP server and compares tokens,
 * cost, time and how many files the agent opened.
 *
 *   node scripts/bench-agent.mjs                 # 3 built-in tasks × 3 runs
 *   node scripts/bench-agent.mjs --runs 5 --tasks my-tasks.txt
 *
 * Needs Claude Code (`claude`) signed in, and Synapse added as an MCP server
 * named "synapse" (`claude mcp add … synapse …`). Run it from the repository
 * folder Synapse has scanned. No code is changed: editing tools are blocked
 * and every task asks for a plan only.
 *
 * Options:
 *   --runs N        runs per task and mode (default 3)
 *   --tasks FILE    one task per line (lines starting with # are skipped)
 *   --server NAME   MCP server name (default "synapse")
 *   --model NAME    pass a model to Claude Code (default: your default)
 *   --out FILE      CSV of every run (default bench-agent-<timestamp>.csv)
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const DEFAULT_TASKS = [
  "Plan how to add rate limiting to the refresh token endpoint.",
  "Plan how to make the PR bot skip pull requests that have the label 'no-synapse'.",
  'Plan how to add a "last used" time to each personal API token and show it in settings.',
];
const SUFFIX =
  " Don't write or edit any code; reply with the plan: files, functions and line ranges to change, and tests to run.";

function parseArgs(argv) {
  const opts = {
    runs: 3,
    tasks: null,
    server: "synapse",
    model: null,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    const value = argv[i + 1];
    if (!(key in opts) || value === undefined) {
      console.error(`Unknown or incomplete option: ${argv[i]}`);
      process.exit(2);
    }
    opts[key] = key === "runs" ? Math.max(1, Number(value) || 3) : value;
    i++;
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const tasks = opts.tasks
  ? readFileSync(opts.tasks, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
  : DEFAULT_TASKS;
const isWindows = process.platform === "win32";

function claude(args, input) {
  return spawnSync("claude", args, {
    input,
    encoding: "utf8",
    shell: isWindows, // claude is a .cmd shim on Windows
    maxBuffer: 64 * 1024 * 1024,
    timeout: 15 * 60 * 1000,
  });
}

const version = claude(["--version"]);
if (version.status !== 0) {
  console.error(
    'Claude Code ("claude") was not found. Install it first: npm install -g @anthropic-ai/claude-code',
  );
  process.exit(1);
}

/** One headless run; the prompt goes in on stdin so nothing needs quoting. */
function run(task, withSynapse) {
  const tool = `mcp__${opts.server}`;
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--disallowedTools",
    withSynapse ? "Edit,Write,NotebookEdit" : `Edit,Write,NotebookEdit,${tool}`,
  ];
  if (withSynapse) args.push("--allowedTools", tool);
  if (opts.model) args.push("--model", opts.model);
  const started = Date.now();
  const res = claude(args, task + SUFFIX);
  const tools = {};
  let result = null;
  for (const line of (res.stdout ?? "").split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === "assistant") {
      for (const part of event.message?.content ?? []) {
        if (part.type === "tool_use")
          tools[part.name] = (tools[part.name] ?? 0) + 1;
      }
    } else if (event.type === "result") {
      result = event;
    }
  }
  if (!result) {
    const why = (res.stderr || res.stdout || "")
      .trim()
      .split("\n")
      .slice(-3)
      .join(" ");
    throw new Error(`Claude Code run failed: ${why || `exit ${res.status}`}`);
  }
  const u = result.usage ?? {};
  const input = u.input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const output = u.output_tokens ?? 0;
  const synapseCalls = Object.entries(tools)
    .filter(([name]) => name.startsWith(`${tool}__`))
    .reduce((n, [, c]) => n + c, 0);
  return {
    mode: withSynapse ? "with" : "without",
    tokens: input + cacheWrite + cacheRead + output,
    fresh: input + cacheWrite + output,
    output,
    cost: result.total_cost_usd ?? 0,
    seconds:
      Math.round((result.duration_ms ?? Date.now() - started) / 100) / 10,
    turns: result.num_turns ?? 0,
    reads: tools.Read ?? 0,
    searches: (tools.Grep ?? 0) + (tools.Glob ?? 0) + (tools.Bash ?? 0),
    synapseCalls,
    error: Boolean(result.is_error),
  };
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pct = (withV, withoutV) =>
  withoutV
    ? `${withV <= withoutV ? "-" : "+"}${Math.round((Math.abs(withoutV - withV) / withoutV) * 100)}%`
    : "n/a";

console.log(
  `Claude Code ${version.stdout.trim()} · ${tasks.length} task(s) × ${opts.runs} run(s) × 2 modes\n`,
);
const rows = [];
tasks.forEach((task, t) => {
  for (let r = 0; r < opts.runs; r++) {
    // Alternate which mode goes first so neither always gets a warm cache.
    const order = r % 2 === 0 ? [true, false] : [false, true];
    for (const withSynapse of order) {
      process.stdout.write(
        `task ${t + 1} run ${r + 1} ${withSynapse ? "with   " : "without"} … `,
      );
      try {
        const row = { task: t + 1, run: r + 1, ...run(task, withSynapse) };
        rows.push(row);
        console.log(
          `${fmt(row.tokens)} tokens · $${row.cost.toFixed(3)} · ${row.seconds}s · ${row.reads} file reads${withSynapse ? ` · ${row.synapseCalls} Synapse calls` : ""}${row.error ? " · ERROR" : ""}`,
        );
      } catch (error) {
        console.log(`failed: ${error.message}`);
      }
    }
  }
});

const header =
  "task,run,mode,tokens,fresh_tokens,output_tokens,cost_usd,seconds,turns,file_reads,searches,synapse_calls,error";
const csv = [
  header,
  ...rows.map((r) =>
    [
      r.task,
      r.run,
      r.mode,
      r.tokens,
      r.fresh,
      r.output,
      r.cost,
      r.seconds,
      r.turns,
      r.reads,
      r.searches,
      r.synapseCalls,
      r.error,
    ].join(","),
  ),
].join("\n");
const out =
  opts.out ??
  `bench-agent-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.csv`;
writeFileSync(out, `${csv}\n`);

console.log("\nMedians per task (with Synapse vs without):");
console.log(
  "task | tokens            | cost             | time          | file reads | Synapse calls",
);
let anyUnused = false;
const totals = { with: [], without: [] };
tasks.forEach((_, t) => {
  const pick = (mode, key) =>
    rows
      .filter((r) => r.task === t + 1 && r.mode === mode && !r.error)
      .map((r) => r[key]);
  const w = (k) => median(pick("with", k));
  const wo = (k) => median(pick("without", k));
  if (!pick("with", "tokens").length || !pick("without", "tokens").length) {
    console.log(`${t + 1}    | not enough successful runs`);
    return;
  }
  totals.with.push(w("tokens"));
  totals.without.push(wo("tokens"));
  if (w("synapseCalls") === 0) anyUnused = true;
  console.log(
    `${String(t + 1).padEnd(4)} | ${fmt(w("tokens"))} vs ${fmt(wo("tokens"))} (${pct(w("tokens"), wo("tokens"))}) | $${w("cost").toFixed(3)} vs $${wo("cost").toFixed(3)} (${pct(w("cost"), wo("cost"))}) | ${w("seconds")}s vs ${wo("seconds")}s | ${w("reads")} vs ${wo("reads")} | ${w("synapseCalls")}`,
  );
});
if (totals.with.length) {
  const sw = totals.with.reduce((a, b) => a + b, 0);
  const swo = totals.without.reduce((a, b) => a + b, 0);
  console.log(
    `\nAll tasks: ${fmt(sw)} vs ${fmt(swo)} tokens (${pct(sw, swo)} with Synapse).`,
  );
}
if (anyUnused)
  console.log(
    "Note: in some tasks the agent never called Synapse. Check `claude mcp list` shows synapse as Connected.",
  );
console.log(`Every run: ${out}`);
