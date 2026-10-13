import { api } from "./api";
import type { WorkspaceRole } from "./auth";

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  memberCount: number;
  createdAt: string;
}

export interface Member {
  userId: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
  createdAt: string;
}

/** Returned once when an invitation is created. `acceptUrl` is never shown again. */
export interface CreatedInvitation extends Invitation {
  acceptUrl: string;
}

const ws = (id: string) => `/workspaces/${encodeURIComponent(id)}`;

export const workspacesApi = {
  list: () => api.get<Workspace[]>("/workspaces"),
  create: (input: { name: string }) =>
    api.post<Workspace>("/workspaces", input),
  get: (id: string) => api.get<Workspace>(ws(id)),
  rename: (id: string, name: string) => api.patch<Workspace>(ws(id), { name }),
  remove: (id: string) => api.delete<void>(ws(id)),

  members: (id: string) => api.get<Member[]>(`${ws(id)}/members`),
  changeRole: (id: string, userId: string, role: WorkspaceRole) =>
    api.patch<Member>(`${ws(id)}/members/${encodeURIComponent(userId)}`, {
      role,
    }),
  removeMember: (id: string, userId: string) =>
    api.delete<void>(`${ws(id)}/members/${encodeURIComponent(userId)}`),

  invitations: (id: string) => api.get<Invitation[]>(`${ws(id)}/invitations`),
  invite: (id: string, input: { email: string; role: WorkspaceRole }) =>
    api.post<CreatedInvitation>(`${ws(id)}/invitations`, input),
  revokeInvitation: (id: string, invitationId: string) =>
    api.delete<void>(
      `${ws(id)}/invitations/${encodeURIComponent(invitationId)}`,
    ),

  acceptInvitation: (token: string) =>
    api.post<{ workspaceId: string; role: WorkspaceRole }>(
      "/invitations/accept",
      { token },
    ),
};

/** Query keys in one place so mutations invalidate the right lists. */
export const workspaceKeys = {
  all: ["workspaces"] as const,
  detail: (id: string) => ["workspaces", id] as const,
  members: (id: string) => ["workspaces", id, "members"] as const,
  invitations: (id: string) => ["workspaces", id, "invitations"] as const,
  repositories: (id: string) => ["workspaces", id, "repositories"] as const,
  installations: (id: string) =>
    ["workspaces", id, "github", "installations"] as const,
};
