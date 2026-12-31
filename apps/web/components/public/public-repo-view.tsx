"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ExternalLink,
  FileSearch,
  Loader2,
  MessageSquareText,
  Search,
} from "lucide-react";

import { ExploreProvider } from "@/components/explore/explore-context";
import { FileStory } from "@/components/explore/file-story";
import { FileTree } from "@/components/explore/file-tree";
import { FindingItem } from "@/components/explore/finding-item";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { FINDING_LABEL, languageName, type FindingType } from "@/lib/explore";
import { buildFileTree } from "@/lib/file-tree";
import { relativeTime } from "@/lib/format";
import {
  EXAMPLE_QUESTIONS,
  forPeople,
  parseEditMap,
  publicApi,
  publicKeys,
  type PublicRepoState,
} from "@/lib/public-repos";
import { rememberRepo } from "@/lib/recent-repos";
import { cn } from "@/lib/utils";

import {
  AnswerNotice,
  AnswerFeedback,
  CheckedAnswerView,
  EditMapView,
  MarkdownText,
  NoMatch,
  OverviewSummary,
} from "./answer-view";

type Tab = "ask" | "overview" | "cleanup" | "files";
const TABS: [Tab, string][] = [
  ["ask", "Ask"],
  ["overview", "Overview"],
  ["cleanup", "Cleanup"],
  ["files", "Files"],
];

/** The last ready state per repo, so a reload or Back shows it at once. */
const STORE_KEY = (full: string) => `synapse:public:${full.toLowerCase()}`;
function readState(full: string): PublicRepoState | null {
  try {
    const raw = sessionStorage.getItem(STORE_KEY(full));
    return raw ? (JSON.parse(raw) as PublicRepoState) : null;
  } catch {
    return null;
  }
}
function writeState(full: string, state: PublicRepoState): void {
  try {
    sessionStorage.setItem(STORE_KEY(full), JSON.stringify(state));
  } catch {
    // Private mode or storage full: the page still works, just refetches.
  }
}

/* ------------------------------------------------------------------------ */
/* Scanning                                                                  */
/* ------------------------------------------------------------------------ */

// The scan maps the code only; PR history is read after, while the page is
// already usable (see HistoryNote).
const STEPS = [
  "Downloading the repository",
  "Reading every file",
  "Building the code graph",
  "Finding dead code and duplicates",
];

function Scanning({ state }: { state: PublicRepoState | undefined }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);
  // Steps advance with time: the pipeline doesn't report fine-grained progress.
  const step =
    state?.status === "queued"
      ? 0
      : Math.min(STEPS.length - 1, Math.floor(elapsed / 9));
  return (
    <div className="mx-auto flex w-full max-w-md animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-5 rounded-2xl border bg-card p-6 shadow-[0_0_80px_-30px_rgba(139,92,246,0.55)]">
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-2 font-medium">
          <Loader2 aria-hidden className="size-4 animate-spin text-brand" />
          {state?.status === "queued" ? "In the queue…" : "Mapping the code…"}
        </p>
        <p className="text-sm text-muted-foreground">
          First time anyone opened this repository. Most take under a minute;
          after that it opens instantly for everyone. Pull request history loads
          afterwards, once the code is ready.
        </p>
      </div>
      <ol className="flex flex-col gap-2.5">
        {STEPS.map((label, i) => (
          <li
            key={label}
            className={cn(
              "flex items-center gap-2.5 text-sm",
              i > step && "text-muted-foreground/60",
            )}
          >
            {i < step ? (
              <Check aria-hidden className="size-4 text-success" />
            ) : i === step ? (
              <Loader2 aria-hidden className="size-4 animate-spin text-brand" />
            ) : (
              <span aria-hidden className="size-4 rounded-full border" />
            )}
            {label}
          </li>
        ))}
      </ol>
      <p className="font-mono text-xs text-muted-foreground">{elapsed}s</p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Tabs                                                                      */
/* ------------------------------------------------------------------------ */

/** How long an answer can take before we explain the wait. */
const SLOW_ANSWER_MS = 6_000;

/** Shown while an answer loads. The first one after a quiet spell is slow. */
function AskWaiting() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), SLOW_ANSWER_MS);
    return () => clearTimeout(id);
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <p
        role="status"
        className="flex items-center gap-2 text-xs text-muted-foreground"
      >
        <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin" />
        {slow
          ? "Waking up the server. The first question can take up to a minute, the next ones are faster."
          : "Finding the code, then reading it to check…"}
      </p>
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

function AskTab({ owner, name }: { owner: string; name: string }) {
  const full = `${owner}/${name}`;
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState<string | null>(null);
  const answer = useQuery({
    queryKey: publicKeys.part(full, "ask", question ?? ""),
    queryFn: () => publicApi.ask(owner, name, question!),
    enabled: !!question,
    staleTime: Infinity,
    retry: false,
  });
  const map = useMemo(
    () => (answer.data ? parseEditMap(answer.data.markdown) : null),
    [answer.data],
  );

  const ask = (q: string) => {
    const text = q.trim();
    if (text.length < 3) return;
    setDraft(text);
    setQuestion(text);
  };

  return (
    <div className="flex flex-col gap-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex gap-2">
          <div className="relative flex-1">
            <MessageSquareText
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label="Your question"
              placeholder="Where would I change… (e.g. add rate limiting)"
              className="h-11 pl-9"
              maxLength={300}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            className="h-11"
            disabled={draft.trim().length < 3}
          >
            Ask
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {EXAMPLE_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => ask(q)}
              className="rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground"
            >
              {q}
            </button>
          ))}
        </div>
      </form>

      {!question ? (
        <p className="text-sm text-muted-foreground">
          Ask where something lives or where a change goes. Synapse answers from
          the code graph, then AI reads that code to confirm the exact place.
          Every answer says whether it was checked.
        </p>
      ) : answer.isPending ? (
        <AskWaiting />
      ) : answer.isError ? (
        <p className="text-sm text-destructive">{errorMessage(answer.error)}</p>
      ) : answer.data.kind !== "change" ? (
        <div className="flex flex-col gap-3">
          {answer.data.ai.status === "checked" && answer.data.ai.summary ? (
            <OverviewSummary
              summary={answer.data.ai.summary}
              label={
                answer.data.kind === "flow"
                  ? "Explained by AI from the traced code below"
                  : undefined
              }
            />
          ) : answer.data.kind === "overview" ? (
            <AnswerNotice answer={answer.data} />
          ) : null}
          <div className="animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both] rounded-xl border bg-card p-5 [animation-delay:120ms]">
            <MarkdownText markdown={forPeople(answer.data.markdown)} />
          </div>
        </div>
      ) : !map ? (
        <NoMatch onAsk={ask} />
      ) : answer.data.ai.status === "checked" && !answer.data.ai.notSure ? (
        <div className="flex flex-col gap-4">
          <CheckedAnswerView ai={answer.data.ai} />
          {map && (
            <details className="group rounded-xl border bg-card/50 p-4">
              <summary className="cursor-pointer text-sm text-muted-foreground select-none">
                All files the code graph found
              </summary>
              <div className="mt-3">
                <EditMapView map={map} lead={null} />
              </div>
            </details>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <AnswerNotice answer={answer.data} />
          <EditMapView
            map={map}
            lead={
              answer.data.confidence === "high" && !answer.data.ai.notSure
                ? "Best match"
                : null
            }
          />
        </div>
      )}
      {answer.data?.eventId && !answer.isFetching && (
        <AnswerFeedback
          key={answer.data.eventId}
          owner={owner}
          name={name}
          eventId={answer.data.eventId}
        />
      )}
    </div>
  );
}

function OverviewTab({ owner, name }: { owner: string; name: string }) {
  const full = `${owner}/${name}`;
  const overview = useQuery({
    queryKey: publicKeys.part(full, "overview"),
    queryFn: () => publicApi.overview(owner, name),
  });
  const map = useQuery({
    queryKey: publicKeys.part(full, "map"),
    queryFn: () => publicApi.map(owner, name),
    staleTime: Infinity,
  });

  return (
    <div className="flex flex-col gap-5">
      {overview.data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Files" value={overview.data.scan?.stats?.files} />
          <Stat label="Lines of code" value={overview.data.scan?.stats?.loc} />
          <Stat label="Pull requests read" value={overview.data.pullRequests} />
          <Stat
            label="Cleanup findings"
            value={Object.values(overview.data.findings).reduce(
              (s, n) => s + (n ?? 0),
              0,
            )}
          />
        </div>
      )}
      {overview.data && overview.data.languages.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {overview.data.languages.slice(0, 6).map((l) => (
            <Badge
              key={l.language}
              variant={l.understood ? "brand" : "outline"}
            >
              {languageName(l.language)} {Math.round(l.share * 100)}%
            </Badge>
          ))}
        </div>
      )}
      <div className="rounded-xl border bg-card p-5">
        {map.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-64" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : map.isError ? (
          <p className="text-sm text-destructive">{errorMessage(map.error)}</p>
        ) : (
          <MarkdownText markdown={forPeople(map.data.markdown)} />
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">
        {value === undefined ? "–" : value.toLocaleString("en-IN")}
      </span>
    </div>
  );
}

function CleanupTab({ owner, name }: { owner: string; name: string }) {
  const full = `${owner}/${name}`;
  const [type, setType] = useState<FindingType | undefined>();
  // Only sure findings by default: a wrong "unused" loses trust fastest.
  const [showAll, setShowAll] = useState(false);
  const findings = useQuery({
    queryKey: publicKeys.part(full, "findings"),
    queryFn: () => publicApi.findings(owner, name),
  });
  if (findings.isPending) return <Skeleton className="h-40 w-full" />;
  if (findings.isError)
    return (
      <p className="text-sm text-destructive">{errorMessage(findings.error)}</p>
    );
  const sure = findings.data.filter((f) => f.confidence === "HIGH");
  const unsure = findings.data.length - sure.length;
  const all = showAll ? findings.data : sure;
  const shown = all.filter((f) => !type || f.type === type).slice(0, 100);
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
              {all.filter((f) => f.type === t).length}
            </span>
          </button>
        ))}
      </div>
      {unsure > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            {showAll
              ? `Including ${unsure} possible finding${unsure === 1 ? "" : "s"}: code may be used in ways Synapse can't see (reflection, config, other repos).`
              : `Showing only findings Synapse is sure about. ${unsure} more ${unsure === 1 ? "is" : "are"} possible but unconfirmed.`}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? "Only sure ones" : "Show possible ones"}
          </Button>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {showAll || unsure === 0
            ? "Nothing to clean up here. Tidy codebase."
            : "No findings Synapse is sure about."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((f) => (
            <FindingItem key={f.id} finding={f} showPath />
          ))}
        </ul>
      )}
    </div>
  );
}

function FilesTab({
  owner,
  name,
  selected,
  onSelect,
}: {
  owner: string;
  name: string;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  const full = `${owner}/${name}`;
  const [filter, setFilter] = useState("");
  const files = useQuery({
    queryKey: publicKeys.part(full, "files"),
    queryFn: () => publicApi.files(owner, name),
  });
  const story = useQuery({
    queryKey: publicKeys.part(full, "file", selected ?? ""),
    queryFn: () => publicApi.file(owner, name, selected!),
    enabled: !!selected,
  });
  const tree = useMemo(
    () => buildFileTree(files.data ?? [], filter),
    [files.data, filter],
  );
  const pane = useRef<HTMLDivElement>(null);
  // Braces matter: newer Chrome's scrollTo() returns a Promise, and an effect
  // that returns anything but a function crashes React on unmount.
  useEffect(() => {
    pane.current?.scrollTo({ top: 0 });
  }, [selected]);

  return (
    <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="flex flex-col gap-3">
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
        <div className="scroll-thin max-h-80 overflow-y-auto rounded-xl border bg-card p-1.5 lg:max-h-[70vh]">
          {files.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <FileTree
              nodes={tree}
              selected={selected}
              onSelect={onSelect}
              expandAll={!!filter.trim()}
            />
          )}
        </div>
      </aside>
      <div
        ref={pane}
        className="scroll-thin min-w-0 rounded-xl border bg-card lg:max-h-[78vh] lg:overflow-y-auto"
      >
        {!selected ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
            <FileSearch aria-hidden className="size-5" />
            Pick a file to see what it does, who uses it and why it exists.
          </div>
        ) : story.isPending ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-5 w-72" />
            <Skeleton className="h-24 w-full" />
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
  );
}

/* ------------------------------------------------------------------------ */
/* The page                                                                  */
/* ------------------------------------------------------------------------ */

export function PublicRepoView({
  owner,
  name,
}: {
  owner: string;
  name: string;
}) {
  const full = `${owner}/${name}`;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab: Tab = TABS.some(([t]) => t === params.get("tab"))
    ? (params.get("tab") as Tab)
    : "ask";
  const selected = params.get("file");
  // Tab and file live in the URL: refresh, share and Back keep your place.
  const go = (next: { tab?: Tab; file?: string | null }) => {
    const q = new URLSearchParams(params.toString());
    const t = next.tab ?? tab;
    if (t === "ask") q.delete("tab");
    else q.set("tab", t);
    if (next.file !== undefined) {
      if (next.file) q.set("file", next.file);
      else q.delete("file");
    }
    const query = q.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
  };

  // Opening scans the repository only when it's new or a day old. Cached for
  // the visit (and the tab, across reloads), so Back never starts it again.
  const [remembered, setRemembered] = useState<PublicRepoState | null>(null);
  useEffect(() => {
    setRemembered(readState(full));
  }, [full]);
  const open = useQuery({
    queryKey: publicKeys.repo(full),
    queryFn: () => publicApi.open(owner, name),
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: false,
    refetchOnMount: false,
    placeholderData: remembered ?? undefined,
  });
  // Poll while the code is mapped (every 3s), then, less often, until the
  // PR history is read too.
  const status = useQuery({
    queryKey: publicKeys.status(full),
    queryFn: () => publicApi.status(owner, name),
    enabled:
      !!open.data &&
      !open.isPlaceholderData &&
      (open.data.status !== "ready" || open.data.historyReady === false),
    gcTime: 60 * 60_000,
    refetchInterval: (q) => {
      const s = q.state.data;
      if (!s) return 3000;
      if (s.status === "failed") return false;
      if (s.status === "ready")
        return s.historyReady === false ? 15_000 : false;
      return 3000;
    },
  });
  const state =
    status.data && status.dataUpdatedAt >= open.dataUpdatedAt
      ? status.data
      : open.data;
  useEffect(() => {
    if (state?.status === "ready") {
      writeState(full, state);
      rememberRepo({
        owner: state.owner,
        name: state.name,
        description: state.description,
      });
    }
  }, [full, state]);

  const openFile = (path: string) => {
    go({ tab: "files", file: path });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const ready = state?.status === "ready";
  const githubUrl = state?.htmlUrl ?? `https://github.com/${full}`;

  return (
    <ExploreProvider
      value={{
        workspaceId: "public",
        repositoryId: `public:${full.toLowerCase()}`,
        commitSha: state?.commitSha ?? null,
        githubBlob: state?.commitSha
          ? `${githubUrl}/blob/${state.commitSha}`
          : null,
        openFile,
        loadSource: (path) => publicApi.source(owner, name, path),
      }}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pt-10 pb-32 sm:px-6 sm:pt-12">
        <header className="flex animate-[fade-up_.6s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-3">
          <Link
            href="/github"
            className="w-fit text-xs text-muted-foreground hover:text-foreground"
          >
            ← Explore another repository
          </Link>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1.5">
              <h1 className="truncate font-mono text-2xl font-semibold tracking-tight">
                <span className="text-muted-foreground">
                  {state?.owner ?? owner}/
                </span>
                {state?.name ?? name}
              </h1>
              {state?.description && (
                <p className="max-w-2xl text-sm text-muted-foreground">
                  {state.description}
                </p>
              )}
              {state?.scannedAt && (
                <p className="text-xs text-muted-foreground">
                  Mapped {relativeTime(state.scannedAt)}
                  {state.commitSha && ` · ${state.commitSha.slice(0, 7)}`}
                </p>
              )}
            </div>
            <Button asChild variant="outline" size="sm" className="shrink-0">
              <a href={githubUrl} target="_blank" rel="noreferrer">
                GitHub
                <ExternalLink aria-hidden />
              </a>
            </Button>
          </div>
        </header>

        {open.isError && !state ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border bg-card p-8 text-center">
            <AlertCircle aria-hidden className="size-6 text-destructive" />
            <p className="text-sm">{errorMessage(open.error)}</p>
            <Button asChild variant="outline" size="sm">
              <Link href="/github">Try another repository</Link>
            </Button>
          </div>
        ) : !state ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-9 w-72" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : !ready && state.status !== "failed" ? (
          <Scanning state={state} />
        ) : state.status === "failed" && !ready ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border bg-card p-8 text-center">
            <AlertCircle aria-hidden className="size-6 text-destructive" />
            <p className="text-sm">
              {state.error ?? "Synapse couldn't map this repository."}
            </p>
            {/* Opening again starts a fresh scan of a failed repository. */}
            <Button
              variant="outline"
              size="sm"
              disabled={open.isFetching}
              onClick={() => {
                void status.refetch();
                void open.refetch();
              }}
            >
              {open.isFetching && (
                <Loader2 aria-hidden className="animate-spin" />
              )}
              Try again
            </Button>
          </div>
        ) : (
          <>
            {state.historyReady === false && (
              <p className="-mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 aria-hidden className="size-3.5 animate-spin" />
                The code is ready. Pull request history is still loading, so
                answers about why code exists get richer in a minute or two.
              </p>
            )}
            <div
              className="flex animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both] gap-1 border-b"
              role="tablist"
            >
              {TABS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  onClick={() => go({ tab: value })}
                  className={cn(
                    "-mb-px border-b-2 px-3 py-2 text-sm transition-[color,border-color] duration-300",
                    tab === value
                      ? "border-brand font-medium text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              key={tab}
              className="animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both]"
            >
              {tab === "ask" && <AskTab owner={owner} name={name} />}
              {tab === "overview" && <OverviewTab owner={owner} name={name} />}
              {tab === "cleanup" && <CleanupTab owner={owner} name={name} />}
              {tab === "files" && (
                <FilesTab
                  owner={owner}
                  name={name}
                  selected={selected}
                  onSelect={(file) => go({ file })}
                />
              )}
            </div>
          </>
        )}
      </div>

      <SignupBar />
    </ExploreProvider>
  );
}

/** The way from a public page to an account: private repos, inside the agent. */
function SignupBar() {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="text-sm">
          <span className="font-medium">Want this for your private repos?</span>{" "}
          <span className="text-muted-foreground">
            Synapse gives Claude Code and Cursor this map before every task.
          </span>
        </p>
        <Button asChild size="sm" className="shrink-0 font-semibold">
          <Link href="/signup">
            Start free
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>
    </div>
  );
}
