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
