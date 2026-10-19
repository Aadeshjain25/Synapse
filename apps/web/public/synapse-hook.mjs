#!/usr/bin/env node
/**
 * Synapse brief hook for Claude Code (UserPromptSubmit).
 *
 * Before Claude sees a coding prompt, this asks Synapse for a brief (files and
 * functions to change, their callers, the pattern to follow, decisions not to
 * break, the tests to run) and adds it to the conversation. Claude starts with
 * the right context instead of searching for it: no extra tool calls.
 *
 * Setup (once per project):
 *   1. Save this file as .claude/synapse-hook.mjs in your repository.
 *   2. Set your Synapse token (Settings → AI agents) as SYNAPSE_TOKEN.
 *   3. Add to .claude/settings.json:
 *      { "hooks": { "UserPromptSubmit": [ { "hooks": [
 *        { "type": "command", "command": "node .claude/synapse-hook.mjs" } ] } ] } }
 *
 * Optional: SYNAPSE_URL (default https://asksynapse.in/api/v1/mcp),
 * SYNAPSE_REPO ("owner/name"; by default read from `git remote get-url origin`).
 * It never blocks you: on any error or timeout it adds nothing.
 */
import { execFileSync } from "node:child_process";

const URL_ = process.env.SYNAPSE_URL || "https://asksynapse.in/api/v1/mcp";
const TOKEN = process.env.SYNAPSE_TOKEN;
const TIMEOUT_MS = Number(process.env.SYNAPSE_TIMEOUT_MS || 20000);

/** Looks like a request to change code (not a question or a chat). */
const TASK =
  /\b(add|fix|implement|chang|updat|refactor|renam|remov|delet|mov|build|creat|make|support|migrat|replac|extract|split|optimi[sz]|handl|plan|log|revok|reject|validat|allow|block|skip|send|stor|sav|show|hid|limit|cach|retr|return|throw|convert|expos|wire|connect|introduc|enabl|disabl|prevent|ensur)\w*\b/i;
/** Questions and chat get no brief ("why is…", "explain…", "thanks"). */
const QUESTION =
  /^\s*(what|why|how|where|who|which|explain|describe|tell me|can you explain|hi|hello|hey|thanks|thank you)\b|\?\s*$/i;
const isTask = (p) =>
  !QUESTION.test(p) && (TASK.test(p) || p.trim().length >= 60);

function git(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

/** "git@github.com:acme/shop.git" or "https://github.com/acme/shop" → "acme/shop" */
export function repoFromRemote(remote) {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(
    remote || "",
  );
  return m ? `${m[1]}/${m[2]}` : undefined;
}

/** `onFail(reason)` says why no brief came back (the hook ignores it; the benchmark records it). */
export async function fetchBrief({
  prompt,
  cwd,
  url = URL_,
  token = TOKEN,
  repo = process.env.SYNAPSE_REPO,
  onFail = () => {},
}) {
  if (
    !token ||
    !prompt ||
    prompt.trim().length < 15 ||
    prompt.trim().startsWith("/") ||
    !isTask(prompt)
  ) {
    onFail("not a coding task or no token");
    return null;
  }
  const head = git(["rev-parse", "HEAD"], cwd);
  const repository =
    repo || repoFromRemote(git(["remote", "get-url", "origin"], cwd));
  const args = { task: prompt.slice(0, 2000) };
  if (/^[0-9a-f]{40}$/i.test(head)) args.head = head;
  if (repository) args.repository = repository;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "plan_change", arguments: args },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      onFail(`HTTP ${res.status}`);
      return null;
    }
    const body = await res.json();
    const result = body?.result;
    if (!result || result.isError) {
      onFail(
        `tool error: ${
          (result?.content || [])
            .map((c) => c.text || "")
            .join(" ")
            .slice(0, 120) ||
          body?.error?.message ||
          "empty"
        }`,
      );
      return null;
    }
    const text = (result.content || [])
      .map((c) => c.text || "")
      .join("\n")
      .trim();
    if (!text || text.includes("No files clearly match this task")) {
      onFail("no matching files");
      return null;
    }
    return text;
  } catch (error) {
    onFail(
      error?.name === "AbortError"
        ? `timeout after ${TIMEOUT_MS / 1000}s`
        : [error?.message, error?.cause?.code].filter(Boolean).join(": ") ||
            String(error),
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function main() {
  let input = {};
  try {
    input = JSON.parse(await readStdin());
  } catch {
    return;
  }
  const brief = await fetchBrief({
    prompt: input.prompt,
    cwd: input.cwd || process.cwd(),
  });
  if (!brief) return;
  const context = [
    "Synapse brief for this task (already fetched from the team's code graph; you do not need to call plan_change).",
    "Use it instead of searching: don't grep for or re-read code it quotes until you edit that file. Before finishing, run check_change with your git diff if the Synapse tools are available.",
    "",
    brief,
  ].join("\n");
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: context,
      },
    }),
  );
}

// Run as a hook; stay importable for the benchmark script.
if (
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())
) {
  main().catch(() => undefined);
}
