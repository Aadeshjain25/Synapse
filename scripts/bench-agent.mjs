#!/usr/bin/env node
/**
 * Measures what Synapse changes for an AI agent: runs the same tasks through
 * headless Claude Code in up to three modes and compares tokens, cost, time,
 * file reads and — for edit tasks — correction cycles (failed test/type-check
 * runs) and whether the result passes your check.
 *
 *   without  Synapse blocked
 *   tool     Synapse MCP tools allowed; the agent decides when to call them
 *   brief    the Synapse brief is fetched first and given with the task
 *            (what the Claude Code hook does), tools still allowed
 *
 *   node scripts/bench-agent.mjs --kind edit --runs 3 \
 *     --verify "pnpm --filter api exec tsc --noEmit"
 *
 * Needs: Claude Code signed in; Synapse added as an MCP server named
 * "synapse" (tool and brief modes); SYNAPSE_TOKEN set (brief mode). Run from
 * the repository Synapse scanned. Edit tasks change files: the working tree
 * must be clean, and every run is reset with `git checkout` + `git clean`.
 *
 * Options:
 *   --runs N          runs per task and mode (default 3)
 *   --modes LIST      default "without,tool,brief"
 *   --kind K          plan | edit | all (default all)
 *   --tasks FILE      one task per line: "plan: …" or "edit: …" (# = comment)
 *   --verify CMD      after each edit run, run CMD; exit 0 = the change holds
 *   --server NAME     MCP server name (default "synapse")
 *   --model NAME      model for Claude Code (default: your default)
 *   --out FILE        CSV of every run (default: your temp folder)
 */
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_TASKS = [
  {
    kind: "plan",
    text: "Plan how to add rate limiting to the refresh token endpoint.",
  },
  {
    kind: "edit",
    text: "Add rate limiting of 20 requests per minute per IP to the refresh token endpoint (POST /auth/refresh), the same way the other auth endpoints are limited. Keep the change small.",
  },
  {
    kind: "edit",
    text: "Rename TokenService.hashToken to TokenService.digest and update every place that uses it.",
  },
  {
    kind: "edit",
    text: "Make the PR bot skip pull requests that have the label 'no-synapse', and add a unit test for it.",
  },
];
const PLAN_SUFFIX =
  " Don't write or edit any code; reply with the plan: files, functions and line ranges to change, and tests to run.";
const EDIT_SUFFIX =
  " Make the change, then type-check and run the relevant tests. Do not commit.";
/** A Bash command that checks the code: tests, type-check, lint, build. */
const CHECK =
  /\b(test|tests|jest|vitest|tsc|lint|eslint|build|e2e|check-types)\b/;
const FAILED =
  /(\bFAIL\b|✕|error TS\d+|Tests?:\s+\d+ failed|failed|ERR!|Error:)/;

function parseArgs(argv) {
  const opts = {
    runs: 3,
    modes: "without,tool,brief",
    kind: "all",
    tasks: null,
    verify: null,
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
const modes = opts.modes
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
for (const m of modes) {
  if (!["without", "tool", "brief"].includes(m)) {
    console.error(`Unknown mode "${m}". Use without, tool, brief.`);
    process.exit(2);
  }
}
const tasks = (
  opts.tasks
    ? readFileSync(opts.tasks, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
        .map((l) => {
          const m = /^(plan|edit):\s*(.+)$/i.exec(l);
          return m
            ? { kind: m[1].toLowerCase(), text: m[2] }
            : { kind: "plan", text: l };
        })
    : DEFAULT_TASKS
).filter((t) => opts.kind === "all" || t.kind === opts.kind);
const isWindows = process.platform === "win32";
const tool = `mcp__${opts.server}`;

function claude(args, input) {
  return spawnSync("claude", args, {
    input,
    encoding: "utf8",
    shell: isWindows, // claude is a .cmd shim on Windows
    maxBuffer: 128 * 1024 * 1024,
    timeout: 30 * 60 * 1000,
  });
}
const sh = (cmd) =>
  execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const version = claude(["--version"]);
if (version.status !== 0) {
  console.error(
    'Claude Code ("claude") was not found. Install it: npm install -g @anthropic-ai/claude-code',
  );
  process.exit(1);
}
if (tasks.some((t) => t.kind === "edit")) {
  if (sh("git status --porcelain").trim()) {
    console.error(
      "Edit tasks change files: commit or stash your changes first (git status must be clean).",
    );
    process.exit(1);
  }
}

// Brief mode reuses the Claude Code hook, so it measures exactly what users get.
let fetchBrief = null;
if (modes.includes("brief")) {
  if (!process.env.SYNAPSE_TOKEN) {
    console.error(
      "Brief mode needs SYNAPSE_TOKEN (Synapse → Settings → AI agents).",
    );
    process.exit(1);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const hook = join(here, "..", "apps", "web", "public", "synapse-hook.mjs");
  ({ fetchBrief } = await import(pathToFileURL(hook).href));
}

function resetTree() {
  sh("git checkout -- .");
  sh("git clean -fdq");
}

/** One headless run; the prompt goes in on stdin so nothing needs quoting. */
async function run(task, mode) {
  const edit = task.kind === "edit";
  const args = ["-p", "--output-format", "stream-json", "--verbose"];
  const blocked = edit ? [] : ["Edit", "Write", "NotebookEdit"];
  if (mode === "without") blocked.push(tool);
  if (blocked.length) args.push("--disallowedTools", blocked.join(","));
  const allowed = mode === "without" ? [] : [tool];
  if (edit) {
    args.push("--permission-mode", "acceptEdits");
    allowed.push(
      "Bash(pnpm:*)",
      "Bash(npx:*)",
      "Bash(git diff:*)",
      "Bash(git status:*)",
      "Bash(git rev-parse:*)",
    );
  }
  if (allowed.length) args.push("--allowedTools", allowed.join(","));
  if (opts.model) args.push("--model", opts.model);

  let prompt = task.text + (edit ? EDIT_SUFFIX : PLAN_SUFFIX);
  let briefChars = 0;
  if (mode === "brief") {
    // Retry once; if there's still no brief, skip the run instead of spending
    // a Claude session on what would really be another "without" run.
    let reason = "";
    let brief = null;
    for (let attempt = 0; attempt < 2 && !brief; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 3000));
      brief = await fetchBrief({
        prompt: task.text,
        cwd: process.cwd(),
        onFail: (why) => (reason = why),
      });
    }
    if (!brief) return { skipped: `no brief (${reason || "unknown"})` };
    briefChars = brief.length;
    prompt = `${prompt}\n\nSynapse brief for this task (already fetched from the team's code graph; you do not need to call plan_change). Use it instead of searching: don't grep for or re-read code it quotes until you edit that file.\n\n${brief}`;
  }

  const started = Date.now();
  const res = claude(args, prompt);
  const tools = {};
  const checks = new Map(); // tool_use id → command
  let checkRuns = 0;
  let failedChecks = 0;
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
        if (part.type !== "tool_use") continue;
        tools[part.name] = (tools[part.name] ?? 0) + 1;
        const cmd =
          part.name === "Bash" ? String(part.input?.command ?? "") : "";
        if (cmd && CHECK.test(cmd)) checks.set(part.id, cmd);
      }
    } else if (event.type === "user") {
      for (const part of event.message?.content ?? []) {
        if (part.type !== "tool_result" || !checks.has(part.tool_use_id))
          continue;
        checkRuns++;
        const text = Array.isArray(part.content)
          ? part.content.map((c) => c.text ?? "").join("\n")
          : String(part.content ?? "");
        if (part.is_error || FAILED.test(text)) failedChecks++;
      }
    } else if (event.type === "result") {
      result = event;
    }
  }

  let verified = "";
  let changed = "";
  if (edit) {
    changed = sh("git diff --shortstat").trim();
    if (opts.verify) {
      try {
        execSync(opts.verify, { stdio: "ignore", timeout: 10 * 60 * 1000 });
        verified = "pass";
      } catch {
        verified = "fail";
      }
    }
    resetTree();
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
  const tokens =
    (u.input_tokens ?? 0) +
    (u.cache_creation_input_tokens ?? 0) +
    (u.cache_read_input_tokens ?? 0) +
    (u.output_tokens ?? 0);
  const synapseCalls = Object.entries(tools)
    .filter(([name]) => name.startsWith(`${tool}__`))
    .reduce((n, [, c]) => n + c, 0);
  const limited =
    (result.is_error &&
      /limit|quota|usage|rate/i.test(String(result.result ?? ""))) ||
    (result.is_error && tokens === 0);
  return {
    mode,
    kind: task.kind,
    tokens,
    output: u.output_tokens ?? 0,
    cost: result.total_cost_usd ?? 0,
    seconds:
      Math.round((result.duration_ms ?? Date.now() - started) / 100) / 10,
    turns: result.num_turns ?? 0,
    reads: tools.Read ?? 0,
    searches: (tools.Grep ?? 0) + (tools.Glob ?? 0),
    synapseCalls,
    briefChars,
    checkRuns,
    failedChecks,
    verified,
    changed,
    error: Boolean(result.is_error),
    limited,
  };
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pct = (v, base) =>
  base
    ? `${v <= base ? "-" : "+"}${Math.round((Math.abs(base - v) / base) * 100)}%`
    : "n/a";

const sessions = tasks.length * opts.runs * modes.length;
console.log(
  `Claude Code ${version.stdout.trim()} · ${tasks.length} task(s) × ${opts.runs} run(s) × ${modes.length} mode(s): ${modes.join(", ")}`,
);
console.log(
  `${sessions} Claude Code session(s), roughly 30k–370k tokens each. Check your usage first; it stops on its own at the limit.\n`,
);
const rows = [];
let stopped = false;
let skipped = 0;
outer: for (const [t, task] of tasks.entries()) {
  for (let r = 0; r < opts.runs; r++) {
    // Rotate which mode goes first so none always gets a warm cache.
    const order = modes.map((_, i) => modes[(i + r) % modes.length]);
    for (const mode of order) {
      process.stdout.write(
        `task ${t + 1} (${task.kind}) run ${r + 1} ${mode.padEnd(7)} … `,
      );
      try {
        const row = { task: t + 1, run: r + 1, ...(await run(task, mode)) };
        if (row.skipped) {
          skipped++;
          console.log(`skipped: ${row.skipped}. No Claude usage spent.`);
          continue;
        }
        if (row.limited) {
          console.log(
            "Claude usage limit reached. Stopping; re-run when it resets.",
          );
          stopped = true;
          break outer;
        }
        rows.push(row);
        console.log(
          [
            `${fmt(row.tokens)} tokens`,
            `$${row.cost.toFixed(3)}`,
            `${row.seconds}s`,
            `${row.reads} reads`,
            mode === "without" ? "" : `${row.synapseCalls} Synapse calls`,
            task.kind === "edit"
              ? `${row.failedChecks}/${row.checkRuns} checks failed`
              : "",
            row.verified ? `verify ${row.verified}` : "",
            row.error ? "ERROR" : "",
          ]
            .filter(Boolean)
            .join(" · "),
        );
      } catch (error) {
        console.log(`failed: ${error.message}`);
        if (task.kind === "edit") {
          try {
            resetTree();
          } catch {
            /* best effort */
          }
        }
      }
    }
  }
}

const header =
  "task,kind,run,mode,tokens,output_tokens,cost_usd,seconds,turns,file_reads,searches,synapse_calls,brief_chars,check_runs,failed_checks,verify,error";
const csv = [
  header,
  ...rows.map((r) =>
    [
      r.task,
      r.kind,
      r.run,
      r.mode,
      r.tokens,
      r.output,
      r.cost,
      r.seconds,
      r.turns,
      r.reads,
      r.searches,
      r.synapseCalls,
      r.briefChars,
      r.checkRuns,
      r.failedChecks,
      r.verified,
      r.error,
    ].join(","),
  ),
].join("\n");
// Outside the repository, so the next run still finds a clean working tree.
const out =
  opts.out ??
  join(
    tmpdir(),
    `bench-agent-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.csv`,
  );
writeFileSync(out, `${csv}\n`);

console.log('\nMedians per task, each mode compared with "without":');
const totals = Object.fromEntries(
  modes.map((m) => [m, { cost: 0, tokens: 0, n: 0 }]),
);
/** Medians per task and mode, so totals only compare tasks both modes ran. */
const perTask = [];
for (const [t, task] of tasks.entries()) {
  const pick = (mode, key) =>
    rows
      .filter((r) => r.task === t + 1 && r.mode === mode && !r.error)
      .map((r) => r[key]);
  console.log(
    `\nTask ${t + 1} (${task.kind}): ${task.text.slice(0, 80)}${task.text.length > 80 ? "…" : ""}`,
  );
  const base = {
    tokens: median(pick("without", "tokens")),
    cost: median(pick("without", "cost")),
  };
  for (const mode of modes) {
    const n = pick(mode, "tokens").length;
    if (!n) {
      console.log(`  ${mode.padEnd(7)} no successful runs`);
      continue;
    }
    const tokens = median(pick(mode, "tokens"));
    const cost = median(pick(mode, "cost"));
    (perTask[t] ??= {})[mode] = { tokens, cost };
    const verifyRuns = pick(mode, "verified").filter(Boolean);
    const passRate = verifyRuns.length
      ? ` · verify ${verifyRuns.filter((v) => v === "pass").length}/${verifyRuns.length}`
      : "";
    const vs =
      mode === "without" || !base.tokens
        ? ""
        : ` (${pct(tokens, base.tokens)} tokens, ${pct(cost, base.cost)} cost)`;
    console.log(
      `  ${mode.padEnd(7)} ${fmt(tokens)} tokens · $${cost.toFixed(3)}${vs} · ${median(pick(mode, "seconds"))}s · ${median(pick(mode, "reads"))} reads` +
        (task.kind === "edit"
          ? ` · ${median(pick(mode, "failedChecks"))} failed checks`
          : "") +
        (mode === "without"
          ? ""
          : ` · ${median(pick(mode, "synapseCalls"))} Synapse calls`) +
        passRate,
    );
  }
}
// Sum each mode over the tasks it ran together with "without".
for (const mode of modes) {
  for (const task of perTask) {
    if (!task?.[mode] || !task.without) continue;
    totals[mode].tokens += task[mode].tokens;
    totals[mode].cost += task[mode].cost;
    totals[mode].n++;
  }
}
const paired = perTask.filter((x) => x?.without).length;
if (totals.without?.n) {
  console.log(
    `\nAll tasks (sum of medians${modes.some((m) => totals[m].n && totals[m].n < paired) ? '; each mode vs "without" on the tasks both ran' : ""}):`,
  );
  for (const mode of modes) {
    const m = totals[mode];
    if (!m.n) continue;
    console.log(
      mode === "without"
        ? `  without ${fmt(m.tokens)} tokens · $${m.cost.toFixed(3)}`
        : (() => {
            // Baseline over the same tasks this mode ran.
            const base = perTask.reduce(
              (acc, x) =>
                x?.[mode] && x.without
                  ? {
                      tokens: acc.tokens + x.without.tokens,
                      cost: acc.cost + x.without.cost,
                    }
                  : acc,
              { tokens: 0, cost: 0 },
            );
            return `  ${mode.padEnd(7)} ${fmt(m.tokens)} tokens · $${m.cost.toFixed(3)} (${pct(m.tokens, base.tokens)} tokens, ${pct(m.cost, base.cost)} cost; ${m.n} task(s))`;
          })(),
    );
  }
}
if (skipped)
  console.log(
    `\n${skipped} brief run(s) skipped: Synapse returned no brief (reason above). They're not in the medians.`,
  );
if (stopped)
  console.log("\nStopped early (usage limit). Partial results above.");
console.log(`\nEvery run: ${out}`);
console.log(
  "Cost is the number to compare: re-sent (cached) context is billed at about a tenth of fresh input.",
);
