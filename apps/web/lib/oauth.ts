import { api } from "./api";

export interface OAuthRequest {
  responseType: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state?: string;
  scope?: string;
}

export interface ConnectedApp {
  id: string;
  client: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** The OAuth parameters an MCP client sent to /oauth/authorize. */
export function readOAuthRequest(params: URLSearchParams): OAuthRequest {
  return {
    responseType: params.get("response_type") ?? "",
    clientId: params.get("client_id") ?? "",
    redirectUri: params.get("redirect_uri") ?? "",
    codeChallenge: params.get("code_challenge") ?? "",
    codeChallengeMethod: params.get("code_challenge_method") ?? "",
    state: params.get("state") ?? undefined,
    scope: params.get("scope") ?? undefined,
  };
}

/** What's wrong with the request before we even ask the API, if anything. */
export function oauthRequestProblem(req: OAuthRequest): string | null {
  if (!req.clientId || !req.redirectUri)
    return "The link is missing the app's details.";
  if (req.responseType !== "code")
    return "This app asked for an unsupported sign-in type.";
  if (req.codeChallengeMethod !== "S256" || !req.codeChallenge)
    return "This app didn't use a secure sign-in (PKCE S256).";
  return null;
}

/** Where to send the user when they decline. */
export function deniedRedirect(req: OAuthRequest): string {
  const url = new URL(req.redirectUri);
  url.searchParams.set("error", "access_denied");
  if (req.state) url.searchParams.set("state", req.state);
  return url.toString();
}

export const oauthApi = {
  check: (clientId: string, redirectUri: string) =>
    api.get<{ clientName: string; redirectHost: string }>(
      `/oauth/authorize/check?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}`,
    ),
  approve: (req: OAuthRequest, workspaceId: string) =>
    api.post<{ redirectTo: string }>("/oauth/authorize", {
      clientId: req.clientId,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      codeChallengeMethod: req.codeChallengeMethod,
      workspaceId,
      state: req.state,
      scope: req.scope,
    }),
  connectedApps: (workspaceId: string) =>
    api.get<ConnectedApp[]>(
      `/workspaces/${encodeURIComponent(workspaceId)}/connected-apps`,
    ),
  disconnect: (workspaceId: string, id: string) =>
    api.delete<void>(
      `/workspaces/${encodeURIComponent(workspaceId)}/connected-apps/${encodeURIComponent(id)}`,
    ),
};
