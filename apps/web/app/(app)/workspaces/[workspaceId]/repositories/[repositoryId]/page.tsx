"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  FileSearch,
  FolderTree,
  GitPullRequest,
  History,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";

import { BacktestReport } from "@/components/app/backtest-report";
import { EmptyState } from "@/components/app/empty-state";
import { SlowHint } from "@/components/app/slow-hint";
import { ExploreProvider } from "@/components/explore/explore-context";
import { FileStory } from "@/components/explore/file-story";
import { FileTree } from "@/components/explore/file-tree";
import { FindingItem } from "@/components/explore/finding-item";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspace } from "@/hooks/use-workspace";
import { errorMessage } from "@/lib/errors";
import {
  FINDING_LABEL,
  exploreApi,
  exploreKeys,
  isScanPending,
  languageNotice,
  type Confidence,
  type ExploreFile,
  type ExploreOverview,
  type FindingType,
} from "@/lib/explore";
import { buildFileTree } from "@/lib/file-tree";
import { relativeTime } from "@/lib/format";
import { repositoriesApi } from "@/lib/repositories";
import { cn } from "@/lib/utils";

type Tab = "explore" | "cleanup" | "caught";

function ScanSummary({ overview }: { overview: ExploreOverview }) {
  const { scan, latest } = overview;
  const pending = isScanPending(latest);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {pending ? (
          <span className="inline-flex items-center gap-1.5 text-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            {latest?.status === "QUEUED" ? "Scan queued…" : "Scanning…"}
          </span>
        ) : scan?.finishedAt ? (
          <span>Scanned {relativeTime(scan.finishedAt)}</span>
        ) : (
          <span>Not scanned yet</span>
        )}
        {scan?.stats && (
          <>
            <span>{(scan.stats.files ?? 0).toLocaleString()} files</span>
            <span>{(scan.stats.symbols ?? 0).toLocaleString()} symbols</span>
            <span>{(scan.stats.edges ?? 0).toLocaleString()} connections</span>
          </>
        )}
        {scan?.commitSha && (
          <span className="font-mono">@{scan.commitSha.slice(0, 7)}</span>
        )}
        <span>
          {overview.pullRequests.toLocaleString()} PRs ·{" "}
          {overview.decisions.toLocaleString()} decisions
          {overview.historySyncedAt
            ? ` · history synced ${relativeTime(overview.historySyncedAt)}`
            : ""}
        </span>
      </div>
      {languageNotice(overview) && (
        <Alert className="border-warning/40 bg-warning/5 text-warning">
          <AlertCircle aria-hidden />
          <span>{languageNotice(overview)}</span>
        </Alert>
      )}
      {latest?.status === "FAILED" && latest.error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <span>Last scan failed: {latest.error}</span>
        </Alert>
      )}
      {overview.historySyncError && (
        <Alert className="border-warning/40 bg-warning/5 text-warning">
          <AlertCircle aria-hidden />
          <span>History sync: {overview.historySyncError}</span>
        </Alert>
      )}
    </div>
  );
}

const CONFIDENCE_FILTERS: { label: string; value?: Confidence }[] = [
  { label: "All" },
  { label: "High", value: "HIGH" },
  { label: "Medium", value: "MEDIUM" },
  { label: "Low", value: "LOW" },
];

function CleanupTab({
  workspaceId,
  repositoryId,
}: {
  workspaceId: string;
  repositoryId: string;
}) {
  const [type, setType] = useState<FindingType | undefined>();
  const [confidence, setConfidence] = useState<Confidence | undefined>();
  const findings = useQuery({
    queryKey: exploreKeys.findings(repositoryId),
    queryFn: () => exploreApi.findings(workspaceId, repositoryId),
  });

  if (findings.isPending) return <Skeleton className="h-40 w-full" />;
  if (findings.isError)
    return (
      <p className="text-sm text-destructive">{errorMessage(findings.error)}</p>
    );

  const all = findings.data;
  const shown = all.filter(
    (f) =>
      (!type || f.type === type) &&
      (!confidence || f.confidence === confidence),
  );
  const count = (t: FindingType) => all.filter((f) => f.type === t).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(Object.keys(FINDING_LABEL) as FindingType[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setType(type === t ? undefined : t)}
            aria-pressed={type === t}
            className={cn(
              "flex flex-col gap-1 rounded-xl border bg-card p-4 text-left transition-colors hover:bg-accent/50",
              type === t && "border-brand/50 bg-brand/5",
            )}
          >
            <span className="text-xs text-muted-foreground">
              {FINDING_LABEL[t]}
            </span>
            <span className="text-2xl font-semibold tabular-nums">
              {count(t)}
            </span>
          </button>
        ))}
      </div>

      <div
        className="inline-flex w-fit rounded-lg border bg-card p-1"
        role="tablist"
      >
        {CONFIDENCE_FILTERS.map((f) => (
          <button
            key={f.label}
            type="button"
            role="tab"
            aria-selected={confidence === f.value}
            onClick={() => setConfidence(f.value)}
            className={cn(
              "h-7 rounded-md px-3 text-xs font-medium transition-colors",
              confidence === f.value
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={<Sparkles />}
          title={
            all.length ? "Nothing matches this filter" : "Nothing to clean up"
          }
          description={
            all.length
              ? "Try another type or confidence."
              : "No dead code, duplicated functions or wasteful calls were found in the latest scan."
          }
        />
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {shown.map((f) => (
            <FindingItem key={f.id} finding={f} showPath />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Shown before a file is picked: the files with the most going on. */
function StartHere({
  files,
  onOpen,
}: {
  files: ExploreFile[];
  onOpen: (path: string) => void;
}) {
  const core = [...files]
    .filter((f) => !/\.(test|spec)\.[jt]sx?$/.test(f.path))
    .sort((a, b) => b.symbols - a.symbols || b.loc - a.loc)
    .slice(0, 8);
  return (
    <div className="flex flex-col gap-5 p-6">
      <div className="flex flex-col gap-1">
        <h2 className="flex items-center gap-2 text-base font-medium">
          <FileSearch className="size-4 text-brand" aria-hidden />
          Pick a file to see its story
        </h2>
        <p className="text-sm text-muted-foreground">
          Why it exists, who knows it, what breaks if it changes, and what can
          be cleaned up.
        </p>
      </div>
      {core.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-muted-foreground">
            Start with the core of this codebase
          </p>
          <ul className="grid grid-cols-1 gap-2 xl:grid-cols-2">
            {core.map((f) => {
              const dir = f.path.slice(0, f.path.lastIndexOf("/") + 1);
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    onClick={() => onOpen(f.path)}
                    className="flex w-full min-w-0 flex-col gap-1 rounded-lg border bg-background/40 px-3 py-2.5 text-left transition-colors hover:border-brand/40 hover:bg-brand/5"
                  >
                    <span className="truncate font-mono text-xs" title={f.path}>
                      <span className="text-muted-foreground">{dir}</span>
                      <span className="font-medium">
                        {f.path.slice(dir.length)}
                      </span>
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {f.symbols} symbols · {f.loc.toLocaleString()} lines
                      {f.findings > 0 ? ` · ${f.findings} to clean up` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function ExploreView() {
  const { workspaceId, canAdmin } = useWorkspace();
  const { repositoryId } = useParams<{ repositoryId: string }>();
  const pathname = usePathname();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("");
  const [treeOpen, setTreeOpen] = useState(false);

  const rawTab = params.get("tab");
  const tab: Tab =
    rawTab === "cleanup" || rawTab === "caught" ? rawTab : "explore";
  const selected = params.get("file");

  const setParams = (next: Record<string, string | null>) => {
    const search = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value === null) search.delete(key);
      else search.set(key, value);
    }
    // Shallow URL update: no server round trip, so a click shows up instantly.
    window.history.replaceState(null, "", `${pathname}?${search.toString()}`);
  };
  const openFile = (path: string) => {
    setTreeOpen(false);
    setParams({ file: path, tab: null });
  };

  const repository = useQuery({
    queryKey: ["repository", repositoryId],
    queryFn: () => repositoriesApi.get(workspaceId, repositoryId),
  });
  const overview = useQuery({
    queryKey: exploreKeys.overview(repositoryId),
    queryFn: () => exploreApi.overview(workspaceId, repositoryId),
    refetchInterval: (query) =>
      isScanPending(query.state.data?.latest) ? 4000 : false,
  });
  const scanId = overview.data?.scan?.id;
  const files = useQuery({
    queryKey: [...exploreKeys.files(repositoryId), scanId],
    queryFn: () => exploreApi.files(workspaceId, repositoryId),
    enabled: !!scanId,
  });
  const storyQuery = (path: string) => ({
    queryKey: [...exploreKeys.file(repositoryId, path), scanId],
    queryFn: () => exploreApi.file(workspaceId, repositoryId, path),
    staleTime: 60_000,
  });
  // Start loading a file's story as soon as the pointer rests on it.
  const prefetchFile = (path: string) => {
    if (scanId) void queryClient.prefetchQuery(storyQuery(path));
  };
  const story = useQuery({
    queryKey: [...exploreKeys.file(repositoryId, selected ?? ""), scanId],
    queryFn: () =>
      exploreApi.file(workspaceId, repositoryId, selected as string),
    enabled: !!scanId && !!selected,
    staleTime: 60_000,
  });

  const scanNow = useMutation({
    mutationFn: () => exploreApi.scanNow(workspaceId, repositoryId),
    onSuccess: async () => {
      toast.success("Scan queued. This page updates when it's done.");
      await queryClient.invalidateQueries({
        queryKey: exploreKeys.all(repositoryId),
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const togglePrBot = useMutation({
    mutationFn: (enabled: boolean) =>
      repositoriesApi.update(workspaceId, repositoryId, {
        prBotEnabled: enabled,
      }),
    onSuccess: async (repo) => {
      toast.success(
        repo.prBotEnabled
          ? "PR bot on: new pushes to open PRs get a Synapse comment."
          : "PR bot off for this repository.",
      );
      await queryClient.invalidateQueries({
        queryKey: ["repository", repositoryId],
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const syncHistory = useMutation({
    mutationFn: () => exploreApi.syncHistory(workspaceId, repositoryId),
    onSuccess: () =>
      toast.success("History sync started. Decisions appear as it runs."),
    onError: (error) => toast.error(errorMessage(error)),
  });

  const tree = useMemo(
    () => buildFileTree(files.data ?? [], filter),
    [files.data, filter],
  );

  const repo = repository.data;
  const githubBlob =
    repo?.htmlUrl && overview.data?.scan?.commitSha
      ? `${repo.htmlUrl}/blob/${overview.data.scan.commitSha}`
      : null;
  const pending = isScanPending(overview.data?.latest);
  const totalFindings = Object.values(overview.data?.findings ?? {}).reduce(
    (sum, n) => sum + (n ?? 0),
    0,
  );

  // Each file opens at the top of its own pane; the page itself never jumps.
  const storyPane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    storyPane.current?.scrollTo({ top: 0 });
  }, [selected]);

  const exploreContext = {
    workspaceId,
    repositoryId,
    commitSha: overview.data?.scan?.commitSha ?? null,
    githubBlob,
    openFile,
  };

  return (
    <ExploreProvider value={exploreContext}>
      <div className="flex flex-col gap-5 lg:h-[calc(100dvh-3rem)]">
        <div className="flex shrink-0 flex-col gap-3">
          <Link
            href={`/workspaces/${workspaceId}/repositories`}
            className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Repositories
          </Link>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-2">
              <h1 className="truncate font-mono text-xl font-semibold tracking-tight">
                {repo ? (
                  <>
                    <span className="text-muted-foreground">{repo.owner}/</span>
                    {repo.name}
                  </>
                ) : (
                  <Skeleton className="h-7 w-56" />
                )}
              </h1>
              {overview.data && <ScanSummary overview={overview.data} />}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {canAdmin && repo && (
                <Button
                  variant="outline"
                  onClick={() =>
                    togglePrBot.mutate(!(repo.prBotEnabled ?? true))
                  }
                  disabled={togglePrBot.isPending}
                  aria-pressed={repo.prBotEnabled ?? true}
                  title="Synapse comments on pull requests with the why, blast radius and risk"
                >
                  <GitPullRequest aria-hidden />
                  PR bot
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[10px] font-semibold",
                      (repo.prBotEnabled ?? true)
                        ? "bg-success/15 text-success"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {(repo.prBotEnabled ?? true) ? "ON" : "OFF"}
                  </span>
                </Button>
              )}
              {canAdmin && (
                <Button
                  variant="outline"
                  onClick={() => syncHistory.mutate()}
                  disabled={syncHistory.isPending}
                >
                  <History aria-hidden />
                  Sync history
                </Button>
              )}
              <Button
                onClick={() => scanNow.mutate()}
                disabled={scanNow.isPending || pending}
              >
                <RefreshCw
                  className={cn(pending && "animate-spin")}
                  aria-hidden
                />
                {pending ? "Scanning" : "Scan now"}
              </Button>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 gap-1 border-b" role="tablist">
          {(
            [
              ["explore", "Explore"],
              ["cleanup", "Cleanup"],
              ["caught", "Would have caught"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() =>
                setParams({ tab: value === "explore" ? null : value })
              }
              className={cn(
                "-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm transition-colors",
                tab === value
                  ? "border-brand font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
              {value === "cleanup" && totalFindings > 0 && (
                <Badge variant="warning">{totalFindings}</Badge>
              )}
            </button>
          ))}
        </div>

        {overview.isPending ? (
          <Skeleton className="h-64 w-full" />
        ) : overview.isError ? (
          <p className="text-sm text-destructive">
            {errorMessage(overview.error)}
          </p>
        ) : !overview.data.scan ? (
          <EmptyState
            icon={
              pending ? <Loader2 className="animate-spin" /> : <FileSearch />
            }
            title={pending ? "Mapping your code…" : "No map yet"}
            description={
              pending
                ? "Synapse is reading the repository and building its graph. Small repos take under a minute."
                : "Run a scan to build the code graph, find dead code and duplicates, and see each file's story."
            }
            action={
              !pending ? (
                <Button
                  onClick={() => scanNow.mutate()}
                  disabled={scanNow.isPending}
                >
                  <RefreshCw aria-hidden />
                  Scan now
                </Button>
              ) : undefined
            }
          />
        ) : tab === "caught" ? (
          <div className="scroll-thin lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
            <BacktestReport
              workspaceId={workspaceId}
              repositoryId={repositoryId}
              htmlUrl={repo?.htmlUrl ?? null}
            />
          </div>
        ) : tab === "cleanup" ? (
          <div className="scroll-thin lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
            <CleanupTab workspaceId={workspaceId} repositoryId={repositoryId} />
          </div>
        ) : (
          <div className="grid gap-5 lg:min-h-0 lg:flex-1 lg:grid-cols-[280px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
            <aside className="flex flex-col gap-3 lg:min-h-0">
              {/* Phones: once a file is open, the tree folds away so the story comes first. */}
              {selected && (
                <button
                  type="button"
                  onClick={() => setTreeOpen(!treeOpen)}
                  aria-expanded={treeOpen}
                  className="flex items-center justify-between rounded-xl border bg-card px-3 py-2.5 text-sm lg:hidden"
                >
                  <span className="flex items-center gap-2">
                    <FolderTree
                      className="size-4 text-muted-foreground"
                      aria-hidden
                    />
                    {treeOpen ? "Hide files" : "Browse files"}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-4 text-muted-foreground transition-transform",
                      treeOpen && "rotate-180",
                    )}
                    aria-hidden
                  />
                </button>
              )}
              <div
                className={cn(
                  "flex flex-col gap-3 lg:flex lg:min-h-0 lg:flex-1",
                  selected && !treeOpen && "hidden",
                )}
              >
                <div className="relative">
                  <Search
                    aria-hidden
                    className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    aria-label="Filter files"
                    placeholder="Filter files"
                    className="h-9 pl-9"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </div>
                <div className="scroll-thin max-h-80 min-h-48 overflow-y-auto rounded-xl border bg-card p-1.5 lg:max-h-none lg:min-h-0 lg:flex-1">
                  {files.isPending ? (
                    <div className="flex flex-col gap-2 p-2">
                      {Array.from({ length: 6 }, (_, i) => (
                        <Skeleton key={i} className="h-4 w-full" />
                      ))}
                    </div>
                  ) : tree.length === 0 ? (
                    <p className="p-3 text-xs text-muted-foreground">
                      No files match.
                    </p>
                  ) : (
                    <FileTree
                      key={scanId}
                      nodes={tree}
                      selected={selected}
                      onSelect={openFile}
                      onPreview={prefetchFile}
                      expandAll={!!filter.trim()}
                    />
                  )}
                </div>
              </div>
            </aside>

            <div
              ref={storyPane}
              className="scroll-thin min-w-0 rounded-xl border bg-card lg:min-h-0 lg:overflow-y-auto"
            >
              {!selected ? (
                <StartHere files={files.data ?? []} onOpen={openFile} />
              ) : story.isPending ? (
                <div className="flex flex-col gap-3 p-5">
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    Loading {selected.slice(selected.lastIndexOf("/") + 1)}…
                  </p>
                  <Skeleton className="h-5 w-72" />
                  <Skeleton className="h-24 w-full" />
                  <Skeleton className="h-24 w-full" />
                  <SlowHint active />
                </div>
              ) : story.isError ? (
                <p className="p-5 text-sm text-destructive">
                  {errorMessage(story.error)}
                </p>
              ) : (
                <FileStory key={story.data.file.path} story={story.data} />
              )}
            </div>
          </div>
        )}
      </div>
    </ExploreProvider>
  );
}

export default function RepositoryExplorePage() {
  return (
    <Suspense>
      <ExploreView />
    </Suspense>
  );
}
