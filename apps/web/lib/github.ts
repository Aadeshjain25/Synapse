import { api } from "./api";

export interface Installation {
  id: string;
  installationId: string;
  accountLogin: string;
  accountType: string;
  status: "ACTIVE" | "SUSPENDED" | "DELETED";
  createdAt: string;
}

export interface AvailableRepository {
  githubRepoId: string;
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  description?: string | null;
  htmlUrl: string;
  connected: boolean;
}

const gh = (workspaceId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/github`;

export const githubApi = {
  installUrl: (workspaceId: string) =>
    api.get<{ url: string }>(`${gh(workspaceId)}/install-url`),
  installations: (workspaceId: string) =>
    api.get<Installation[]>(`${gh(workspaceId)}/installations`),
  availableRepositories: (workspaceId: string, installationId: string) =>
    api.get<AvailableRepository[]>(
      `${gh(workspaceId)}/installations/${encodeURIComponent(installationId)}/repositories`,
    ),
  connect: (
    workspaceId: string,
    input: { installationId: string; githubRepoIds: string[] },
  ) => api.post<unknown[]>(`${gh(workspaceId)}/repositories`, input),
};

/** Friendly text for ?github_error=… codes after the GitHub App install flow. */
export function githubErrorMessage(code: string): string {
  switch (code) {
    case "github_disabled":
      return "The GitHub App isn't configured on this server yet.";
    case "denied":
    case "access_denied":
      return "GitHub access was cancelled.";
    case "invalid_state":
      return "That GitHub link expired. Start the connection again.";
    case "forbidden":
      return "Only workspace admins can connect GitHub.";
    case "conflict":
      return "That GitHub installation is already linked to another workspace.";
    case "missing_installation":
      return "GitHub didn't send an installation. Please try again.";
    default:
      return "Connecting GitHub didn't work. Please try again.";
  }
}
