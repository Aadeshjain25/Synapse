"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  apiTokenKeys,
  apiTokensApi,
  claudeAppSteps,
  claudeCodeCommand,
  cursorConfig,
  hookSettings,
  hookSetup,
  mcpUrl,
  type CreatedApiToken,
} from "@/lib/api-tokens";
import { errorMessage } from "@/lib/errors";
import { oauthApi } from "@/lib/oauth";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Claude Code Stop hook: when the agent is about to finish with uncommitted
 * changes and hasn't run check_change, ask it to (once). Plain Node, works on
 * macOS, Linux and Windows.
 */
const CHECK_HOOK_SCRIPT = `// .claude/hooks/synapse-check.js: before the agent finishes, make it check its change with Synapse.
let input = "";
process.stdin.on("data", (c) => (input += c)).on("end", () => {
  const event = JSON.parse(input || "{}");
  if (event.stop_hook_active) return; // already asked once this turn
  let diff = "";
  try {
    diff = require("child_process").execSync("git diff HEAD", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  } catch {}
  if (!diff.trim()) return; // nothing changed
  try {
    const log = require("fs").readFileSync(event.transcript_path, "utf8");
    if (log.slice(-400000).includes("check_change")) return; // already checked
  } catch {}
  console.log(JSON.stringify({
    decision: "block",
    reason: "Before finishing: call the Synapse check_change tool with the output of \\\`git diff HEAD\\\`, fix anything it flags, run the tests it lists, then finish.",
  }));
});
`;

const CHECK_HOOK_SETTINGS = `{
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node .claude/hooks/synapse-check.js" }] }
    ]
  }
}`;

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it manually.");
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {copied ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="scroll-thin overflow-x-auto rounded-lg border bg-background px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre text-zinc-300">
        {text}
      </pre>
    </div>
  );
}

const TOOLS = [
  ["plan_change", "files and lines to touch, what to reuse, what not to break"],
  ["read_code", "one function or a file outline, not the whole file"],
  ["why", "the reasons behind a file or line, from PRs and commits"],
  ["blast_radius", "every caller, with the calling line"],
  [
    "find_existing",
    "existing helpers, so the agent reuses instead of duplicating",
  ],
  ["tests_for", "only the tests that cover the change"],
  ["repo_map", "one-screen map of an unfamiliar repo"],
  ["show_pattern", "how this codebase already does something"],
  ["check_change", "checks the git diff before the agent finishes"],
] as const;

type Client = "claude" | "cursor" | "app" | "hook";

const CLIENTS = [
  ["claude", "Claude Code"],
  ["cursor", "Cursor"],
  ["app", "Claude app (sign in)"],
  ["hook", "Auto brief (hook)"],
] as const;

const noop = () => () => {};

/** Apps connected with "Sign in with Synapse" (Claude.ai, Cowork…). */
function ConnectedApps({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const key = ["connected-apps", workspaceId] as const;
  const apps = useQuery({
    queryKey: key,
    queryFn: () => oauthApi.connectedApps(workspaceId),
  });
  const disconnect = useMutation({
    mutationFn: (id: string) => oauthApi.disconnect(workspaceId, id),
    onSuccess: async () => {
      toast.success("Disconnected. The app loses access right away.");
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (!apps.data?.length) return null;
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <Link2 className="size-4 text-muted-foreground" aria-hidden />
        Connected apps
      </h3>
      <ul className="divide-y rounded-lg border">
        {apps.data.map((a) => (
          <li
            key={a.id}
            className="flex items-center gap-3 px-3 py-2.5 text-sm"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{a.client}</span>
              <span className="text-xs text-muted-foreground">
                connected {relativeTime(a.createdAt)} ·{" "}
                {a.lastUsedAt
                  ? `last used ${relativeTime(a.lastUsedAt)}`
                  : "never used"}
              </span>
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              aria-label={`Disconnect ${a.client}`}
              disabled={disconnect.isPending}
              onClick={() => disconnect.mutate(a.id)}
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Personal tokens for AI agents and the copy-paste setup for Claude Code and
 * Cursor (Synapse's MCP server).
 */
export function AiAgentsCard({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const [client, setClient] = useState<Client>("claude");
  // The origin is only known in the browser; render a relative URL on the server.
  const url = useSyncExternalStore(noop, mcpUrl, () => "/api/v1/mcp");
  const origin = url.replace(/\/api\/v1\/mcp$/, "");

  const tokens = useQuery({
    queryKey: apiTokenKeys.list(workspaceId),
    queryFn: () => apiTokensApi.list(workspaceId),
  });
  const create = useMutation({
    mutationFn: (tokenName: string) =>
      apiTokensApi.create(workspaceId, tokenName),
    onSuccess: async (token) => {
      setCreated(token);
      setName("");
      await queryClient.invalidateQueries({
        queryKey: apiTokenKeys.list(workspaceId),
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => apiTokensApi.revoke(workspaceId, id),
    onSuccess: async () => {
      toast.success("Token revoked. Agents using it lose access right away.");
      await queryClient.invalidateQueries({
        queryKey: apiTokenKeys.list(workspaceId),
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed) create.mutate(trimmed);
  }

  const placeholder = "<your-token>";
  const shown = created?.token ?? placeholder;

  return (
    <Card>
      <div className="flex flex-col gap-1.5">
        <CardTitle className="flex items-center gap-2 text-base">
          <Bot className="size-4 text-brand" aria-hidden />
          AI agents: Claude Code and Cursor
        </CardTitle>
        <CardDescription>
          Give your coding agent Synapse&apos;s context before it writes code.
          It connects over MCP with a personal token and can only read this
          workspace.
        </CardDescription>
      </div>

      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {TOOLS.map(([tool, what]) => (
          <li
            key={tool}
            className="rounded-lg border bg-background/40 px-3 py-2 text-xs"
          >
            <span className="font-mono text-brand">{tool}</span>
            <span className="text-muted-foreground"> · {what}</span>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-3">
        <div className="flex w-fit flex-wrap gap-1 rounded-lg border bg-background/40 p-1 text-xs">
          {CLIENTS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setClient(value)}
              aria-pressed={client === value}
              className={cn(
                "rounded-md px-3 py-1.5 font-medium transition-colors",
                client === value
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {client === "claude" && (
          <>
            <CopyBlock
              label="Sign in with Synapse (no token): run in your project folder, then /mcp → Authenticate"
              text={`claude mcp add --transport http synapse ${url}`}
            />
            <CopyBlock
              label="Or with a personal token"
              text={claudeCodeCommand(url, placeholder)}
            />
            <p className="text-sm text-muted-foreground">
              Recommended: auto-check before finishing. When Claude says
              it&apos;s done, Synapse checks the change first (callers still
              using old code, decisions it breaks, tests to run), so mistakes
              get fixed before you review.
            </p>
            <CopyBlock
              label="1. Save as .claude/hooks/synapse-check.js"
              text={CHECK_HOOK_SCRIPT}
            />
            <CopyBlock
              label="2. Add to .claude/settings.json (merge with what's there)"
              text={CHECK_HOOK_SETTINGS}
            />
          </>
        )}
        {client === "cursor" && (
          <CopyBlock
            label="Add to .cursor/mcp.json (project) or ~/.cursor/mcp.json"
            text={cursorConfig(url, placeholder)}
          />
        )}
        {client === "app" && (
          <CopyBlock
            label="Claude.ai, Claude Desktop and Cowork"
            text={claudeAppSteps(url)}
          />
        )}
        {client === "hook" && (
          <>
            <p className="text-xs text-muted-foreground">
              Claude Code only: before each coding prompt, the Synapse brief is
              added automatically, so Claude starts with the right files,
              callers and tests instead of searching. Add the MCP server too
              (Claude Code tab) for check_change and the other tools.
            </p>
            <CopyBlock
              label="1 · Download the hook and set your token"
              text={hookSetup(origin, placeholder)}
            />
            <CopyBlock
              label="2 · Add to .claude/settings.json"
              text={hookSettings()}
            />
          </>
        )}
        <p className="text-xs text-muted-foreground">
          Create a token below; the setup is filled in with it, ready to copy.
        </p>
      </div>

      <div className="flex flex-col gap-3 border-t pt-4">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden />
          Your tokens
        </h3>
        <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
          <div className="flex-1">
            <Label htmlFor="token-name" className="sr-only">
              Token name
            </Label>
            <Input
              id="token-name"
              placeholder="e.g. Claude Code on my laptop"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            {create.isPending && (
              <Loader2 className="animate-spin" aria-hidden />
            )}
            Create token
          </Button>
        </form>

        {tokens.isPending ? (
          <Skeleton className="h-12 w-full" />
        ) : tokens.isError ? (
          <p className="text-sm text-destructive">
            {errorMessage(tokens.error)}
          </p>
        ) : tokens.data.length === 0 ? (
          <p className="text-xs text-muted-foreground">No tokens yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {tokens.data.map((t) => (
              <li
                key={t.id}
                className="flex items-center gap-3 px-3 py-2.5 text-sm"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.name}</span>
                  <span className="text-xs text-muted-foreground">
                    <span className="font-mono">{t.prefix}…</span> · created{" "}
                    {relativeTime(t.createdAt)} ·{" "}
                    {t.lastUsedAt
                      ? `last used ${relativeTime(t.lastUsedAt)}`
                      : "never used"}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0"
                  aria-label={`Revoke ${t.name}`}
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(t.id)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConnectedApps workspaceId={workspaceId} />

      <Dialog
        open={!!created}
        onOpenChange={(open) => !open && setCreated(null)}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Token created</DialogTitle>
            <DialogDescription>
              Copy it now: Synapse only keeps a hash, so it won&apos;t be shown
              again. Treat it like a password.
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-col gap-4">
            <CopyBlock label="Token" text={shown} />
            <CopyBlock
              label="Claude Code: run in your project folder"
              text={claudeCodeCommand(url, shown)}
            />
            <CopyBlock
              label="Cursor: .cursor/mcp.json"
              text={cursorConfig(url, shown)}
            />
            <p className="text-xs text-muted-foreground">
              Then ask your agent something like: &quot;Use Synapse plan_change
              before you start: add rate limiting to the login endpoint.&quot;
            </p>
          </div>
          <DialogFooter>
            <Button onClick={() => setCreated(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
