import { api } from "./api";

export interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface CreatedApiToken extends ApiToken {
  /** Shown once. Synapse keeps only a hash. */
  token: string;
}

const base = (workspaceId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/api-tokens`;

export const apiTokensApi = {
  list: (workspaceId: string) => api.get<ApiToken[]>(base(workspaceId)),
  create: (workspaceId: string, name: string) =>
    api.post<CreatedApiToken>(base(workspaceId), { name }),
  revoke: (workspaceId: string, id: string) =>
    api.delete<void>(`${base(workspaceId)}/${encodeURIComponent(id)}`),
};

export const apiTokenKeys = {
  list: (workspaceId: string) => ["api-tokens", workspaceId] as const,
};

/** Where agents reach the MCP server: this origin, proxied to the API. */
export const mcpUrl = () =>
  typeof window === "undefined"
    ? "/api/v1/mcp"
    : `${window.location.origin}/api/v1/mcp`;

export const claudeCodeCommand = (url: string, token: string) =>
  `claude mcp add --transport http synapse ${url} --header "Authorization: Bearer ${token}"`;

export const cursorConfig = (url: string, token: string) =>
  JSON.stringify(
    {
      mcpServers: {
        synapse: { url, headers: { Authorization: `Bearer ${token}` } },
      },
    },
    null,
    2,
  );

/** Claude.ai, Claude Desktop and Cowork: a custom connector + Sign in with Synapse. */
export const claudeAppSteps = (url: string) =>
  [
    "Customize → Connectors → + Add → Add custom connector",
    "Name: Synapse",
    `URL: ${url}`,
    "Click Add, then Connect: sign in to Synapse and click Allow.",
    "No token needed. Disconnect any time below.",
  ].join("\n");

/** The Claude Code hook that adds the Synapse brief before every coding prompt. */
export const hookSettings = () =>
  JSON.stringify(
    {
      hooks: {
        UserPromptSubmit: [
          {
            hooks: [
              { type: "command", command: "node .claude/synapse-hook.mjs" },
            ],
          },
        ],
      },
    },
    null,
    2,
  );

export const hookSetup = (origin: string, token: string) =>
  [
    "# In your project folder (Windows: use curl.exe)",
    `curl -o .claude/synapse-hook.mjs ${origin}/synapse-hook.mjs`,
    "",
    "# Your token: Windows (then open a new terminal)",
    `setx SYNAPSE_TOKEN ${token}`,
    "# macOS / Linux (add to ~/.zshrc or ~/.bashrc)",
    `export SYNAPSE_TOKEN=${token}`,
  ].join("\n");
