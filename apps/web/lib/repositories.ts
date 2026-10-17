import { api } from "./api";

export type RepositoryStatus = "ACTIVE" | "DISCONNECTED" | "ARCHIVED";
export type RepositoryVisibility = "PUBLIC" | "PRIVATE" | "INTERNAL";

export interface Repository {
  id: string;
  workspaceId: string;
  installationId: string | null;
  githubRepoId: string | null;
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  defaultBranch: string;
  visibility: RepositoryVisibility;
  htmlUrl: string | null;
  status: RepositoryStatus;
  lastScannedAt: string | null;
  historySyncedAt?: string | null;
  historySyncError?: string | null;
  /** PR bot comments on pull requests. */
  prBotEnabled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface RepositoryFilters {
  page?: number;
  limit?: number;
  status?: RepositoryStatus;
  search?: string;
}

export function repositoriesQuery(filters: RepositoryFilters): string {
  const params = new URLSearchParams();
  if (filters.page && filters.page > 1)
    params.set("page", String(filters.page));
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.status) params.set("status", filters.status);
  const search = filters.search?.trim();
  if (search) params.set("search", search);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

const repos = (workspaceId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/repositories`;

export const repositoriesApi = {
  list: (workspaceId: string, filters: RepositoryFilters = {}) =>
    api.get<Paginated<Repository>>(
      `${repos(workspaceId)}${repositoriesQuery(filters)}`,
    ),
  get: (workspaceId: string, id: string) =>
    api.get<Repository>(`${repos(workspaceId)}/${encodeURIComponent(id)}`),
  update: (
    workspaceId: string,
    id: string,
    body: Partial<Pick<Repository, "prBotEnabled">>,
  ) =>
    api.patch<Repository>(
      `${repos(workspaceId)}/${encodeURIComponent(id)}`,
      body,
    ),
  remove: (workspaceId: string, id: string) =>
    api.delete<void>(`${repos(workspaceId)}/${encodeURIComponent(id)}`),
};
