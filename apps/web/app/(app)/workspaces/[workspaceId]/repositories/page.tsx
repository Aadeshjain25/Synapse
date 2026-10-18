"use client";

import { Suspense, useDeferredValue, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderGit2,
  GitBranch,
  Github,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { GettingStarted } from "@/components/app/getting-started";
import { PageHeader } from "@/components/app/page-header";
import { ConnectGithubButton } from "@/components/workspace/connect-github-button";
import { ConnectRepositoriesDialog } from "@/components/workspace/connect-repositories-dialog";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspace } from "@/hooks/use-workspace";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/format";
import { githubApi, githubErrorMessage, type Installation } from "@/lib/github";
import {
  repositoriesApi,
  type Repository,
  type RepositoryStatus,
} from "@/lib/repositories";
import { cn } from "@/lib/utils";
import { workspaceKeys } from "@/lib/workspaces";

const PAGE_SIZE = 20;

const FILTERS: { label: string; value?: RepositoryStatus }[] = [
  { label: "All" },
  { label: "Active", value: "ACTIVE" },
  { label: "Disconnected", value: "DISCONNECTED" },
  { label: "Archived", value: "ARCHIVED" },
];

function GithubNotice() {
  const params = useSearchParams();
  const github = params.get("github");
  const error = params.get("github_error");

  if (github === "connected") {
    return (
      <Alert className="border-success/40 bg-success/5 text-success">
        <CheckCircle2 aria-hidden />
        <span>
          GitHub is connected. Add the repositories Synapse should map.
        </span>
      </Alert>
    );
  }
  if (github === "pending_approval") {
    return (
      <Alert className="border-warning/40 bg-warning/5 text-warning">
        <Clock aria-hidden />
        <span>
          Your GitHub organization needs an owner to approve the Synapse app.
          It&apos;ll show up here once they do.
        </span>
      </Alert>
    );
  }
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircle aria-hidden />
        <span>{githubErrorMessage(error)}</span>
      </Alert>
    );
  }
  return null;
}

const STATUS_BADGE: Record<
  RepositoryStatus,
  { label: string; variant: "success" | "warning" | "outline" }
> = {
  ACTIVE: { label: "Active", variant: "success" },
  DISCONNECTED: { label: "Disconnected", variant: "warning" },
  ARCHIVED: { label: "Archived", variant: "outline" },
};

function InstallationsBar({
  installations,
  workspaceId,
  canAdmin,
}: {
  installations: Installation[];
  workspaceId: string;
  canAdmin: boolean;
}) {
  const visible = installations.filter((i) => i.status !== "DELETED");
  if (!visible.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>Connected GitHub:</span>
      {visible.map((i) => (
        <Badge
          key={i.id}
          variant={i.status === "ACTIVE" ? "default" : "warning"}
          className="font-mono"
        >
          <Github aria-hidden />
          {i.accountLogin}
          {i.status === "SUSPENDED" && " · suspended"}
        </Badge>
      ))}
      {canAdmin && (
        <ConnectGithubButton
          workspaceId={workspaceId}
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs text-muted-foreground"
          title="Install Synapse on another GitHub account or organization"
        >
          Add another account or org
        </ConnectGithubButton>
      )}
    </div>
  );
}

function RepositoryRow({
  repo,
  canAdmin,
  onRemove,
}: {
  repo: Repository;
  canAdmin: boolean;
  onRemove: (repo: Repository) => void;
}) {
  const status = STATUS_BADGE[repo.status];
  return (
    <li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
          <FolderGit2 className="size-4" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              href={`/workspaces/${repo.workspaceId}/repositories/${repo.id}`}
              className="truncate font-mono text-sm hover:underline"
            >
              <span className="text-muted-foreground">{repo.owner}/</span>
              <span className="font-medium">{repo.name}</span>
            </Link>
            {repo.visibility !== "PUBLIC" && (
              <Lock
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-label={repo.visibility.toLowerCase()}
              />
            )}
          </div>
          {repo.description && (
            <p className="line-clamp-1 text-xs text-muted-foreground">
              {repo.description}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-11 text-xs text-muted-foreground sm:pl-0">
        <span className="inline-flex items-center gap-1.5 font-mono">
          <GitBranch className="size-3.5" aria-hidden />
          {repo.defaultBranch}
        </span>
        <span className="sm:w-32">
          {repo.lastScannedAt
            ? `Scanned ${relativeTime(repo.lastScannedAt)}`
            : "Not scanned yet"}
        </span>
        <Badge variant={status.variant}>{status.label}</Badge>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="-my-1 ml-auto size-8 sm:ml-0"
              aria-label={`Actions for ${repo.fullName}`}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link
                href={`/workspaces/${repo.workspaceId}/repositories/${repo.id}`}
              >
                <FolderGit2 aria-hidden />
                Explore
              </Link>
            </DropdownMenuItem>
            {repo.htmlUrl && (
              <DropdownMenuItem asChild>
                <a href={repo.htmlUrl} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden />
                  Open on GitHub
                </a>
              </DropdownMenuItem>
            )}
            {canAdmin && (
              <>
                {repo.htmlUrl && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => onRemove(repo)}
                >
                  <Trash2 aria-hidden />
                  Remove from Synapse
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function RepositoriesView() {
  const { workspaceId, canAdmin } = useWorkspace();
  const params = useSearchParams();
  const queryClient = useQueryClient();

  const [status, setStatus] = useState<RepositoryStatus | undefined>();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const deferredSearch = useDeferredValue(search);
  const [adding, setAdding] = useState(
    () => params.get("github") === "connected",
  );
  const [removing, setRemoving] = useState<Repository | null>(null);

  const installations = useQuery({
    queryKey: workspaceKeys.installations(workspaceId),
    queryFn: () => githubApi.installations(workspaceId),
  });

  const filters = { page, limit: PAGE_SIZE, status, search: deferredSearch };
  const repositories = useQuery({
    queryKey: [...workspaceKeys.repositories(workspaceId), filters],
    queryFn: () => repositoriesApi.list(workspaceId, filters),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: (repo: Repository) =>
      repositoriesApi.remove(workspaceId, repo.id),
    onSuccess: async (_, repo) => {
      toast.success(`Removed ${repo.fullName}`);
      await queryClient.invalidateQueries({
        queryKey: workspaceKeys.repositories(workspaceId),
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const hasInstallation = !!installations.data?.some(
    (i) => i.status === "ACTIVE",
  );
  const isFiltered = !!status || !!deferredSearch.trim();
  const total = repositories.data?.meta.total ?? 0;
  const totalPages = repositories.data?.meta.totalPages ?? 1;

  const headerActions = canAdmin ? (
    hasInstallation ? (
      <Button onClick={() => setAdding(true)}>
        <Plus aria-hidden />
        Add repositories
      </Button>
    ) : (
      <ConnectGithubButton workspaceId={workspaceId} />
    )
  ) : undefined;

  return (
    <>
      <PageHeader
        title="Repositories"
        description="The code Synapse maps for this workspace. Every push keeps the map fresh."
        actions={installations.isSuccess ? headerActions : undefined}
      />

      <GettingStarted workspaceId={workspaceId} />

      <Suspense>
        <GithubNotice />
      </Suspense>

      {installations.data && (
        <InstallationsBar
          installations={installations.data}
          workspaceId={workspaceId}
          canAdmin={canAdmin}
        />
      )}

      {installations.isSuccess &&
      !hasInstallation &&
      total === 0 &&
      !isFiltered ? (
        <EmptyState
          icon={<Github />}
          title="Connect GitHub to get started"
          description={
            canAdmin
              ? "Install the Synapse GitHub App and choose which repositories it can see. Nothing is ever written to your code."
              : "An admin of this workspace needs to connect GitHub first."
          }
          action={
            canAdmin ? (
              <ConnectGithubButton workspaceId={workspaceId} size="lg" />
            ) : undefined
          }
        />
      ) : (
        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              role="tablist"
              aria-label="Filter by status"
              className="inline-flex w-fit rounded-lg border bg-card p-1"
            >
              {FILTERS.map((f) => (
                <button
                  key={f.label}
                  role="tab"
                  type="button"
                  aria-selected={status === f.value}
                  onClick={() => {
                    setStatus(f.value);
                    setPage(1);
                  }}
                  className={cn(
                    "h-7 rounded-md px-3 text-xs font-medium transition-colors",
                    status === f.value
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="relative sm:w-64">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                aria-label="Search repositories"
                placeholder="Search repositories"
                className="h-9 pl-9"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border bg-card">
            {repositories.isPending ? (
              <ul className="divide-y">
                {Array.from({ length: 3 }, (_, i) => (
                  <li key={i} className="flex items-center gap-3 px-4 py-4">
                    <Skeleton className="size-8" />
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="ml-auto h-4 w-24" />
                  </li>
                ))}
              </ul>
            ) : repositories.isError ? (
              <p className="p-6 text-sm text-destructive">
                {errorMessage(repositories.error)}
              </p>
            ) : repositories.data.data.length === 0 ? (
              <EmptyState
                className="m-4 border-0"
                icon={<FolderGit2 />}
                title={
                  isFiltered
                    ? "No repositories match"
                    : "No repositories connected yet"
                }
                description={
                  isFiltered
                    ? "Try another filter or search."
                    : canAdmin
                      ? "Add the repositories your team asks about most."
                      : "An admin can add repositories from GitHub."
                }
                action={
                  !isFiltered && canAdmin && hasInstallation ? (
                    <Button onClick={() => setAdding(true)}>
                      <Plus aria-hidden />
                      Add repositories
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <ul
                className={cn(
                  "divide-y transition-opacity",
                  repositories.isPlaceholderData && "opacity-60",
                )}
              >
                {repositories.data.data.map((repo) => (
                  <RepositoryRow
                    key={repo.id}
                    repo={repo}
                    canAdmin={canAdmin}
                    onRemove={setRemoving}
                  />
                ))}
              </ul>
            )}
          </div>

          {repositories.data && total > 0 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {total} {total === 1 ? "repository" : "repositories"}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <span>
                    {page} / {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {canAdmin && installations.data && (
        <ConnectRepositoriesDialog
          workspaceId={workspaceId}
          installations={installations.data}
          open={adding && hasInstallation}
          onOpenChange={setAdding}
        />
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove repository?"
        description={
          <>
            <span className="font-mono text-foreground">
              {removing?.fullName}
            </span>{" "}
            and its scan history will be removed from Synapse. Nothing changes
            on GitHub, and you can add it again later.
          </>
        }
        confirmLabel="Remove"
        onConfirm={() =>
          removing ? remove.mutateAsync(removing) : Promise.resolve()
        }
      />
    </>
  );
}

export default function RepositoriesPage() {
  return (
    <Suspense>
      <RepositoriesView />
    </Suspense>
  );
}
