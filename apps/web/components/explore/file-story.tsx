"use client";

import { useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitPullRequest,
  Lightbulb,
  Quote,
  Users,
} from "lucide-react";

import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { FileStory as Story } from "@/lib/explore";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CodeReceipt } from "./code-receipt";
import { useExplore } from "./explore-context";
import { FindingItem } from "./finding-item";

type StoryTab = "overview" | "code" | "impact" | "history";

const SOURCE_LABEL: Record<string, string> = {
  PULL_REQUEST: "PR description",
  REVIEW_COMMENT: "Review comment",
  REVERT: "Revert",
  ISSUE: "Issue",
  COMMIT: "Commit",
  CONFIRMED_NOTE: "Team note",
};

const plural = (n: number, word: string) =>
  `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

function SectionTitle({
  icon,
  title,
  hint,
}: {
  icon?: ReactNode;
  title: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <h3 className="flex items-center gap-2 text-sm font-medium [&_svg]:size-4 [&_svg]:text-brand">
        {icon}
        {title}
      </h3>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-lg border border-dashed px-4 py-4 text-sm text-muted-foreground">
    {children}
  </p>
);

/* ---------------------------------------------------------------- Overview */

function Decisions({ story }: { story: Story }) {
  const { file } = story;
  // Public repo pages have no Sync history button.
  const publicPage = !!useExplore().loadSource;
  if (story.decisions.length === 0) {
    const words = story.pullRequests.filter((pr) => pr.excerpt).slice(0, 3);
    if (words.length === 0)
      return (
        <Empty>
          No recorded reasons for this file yet. They come from pull request
          descriptions, review discussions and reverts.
          {!publicPage && (
            <>
              {" "}
              Use <span className="text-foreground">Sync history</span> to pull
              them in.
            </>
          )}
        </Empty>
      );
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          No decision extracted yet. Here is what the PRs that changed this file
          said, in their own words:
        </p>
        {words.map((pr) => (
          <PrQuote key={pr.number} pr={pr} />
        ))}
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-4">
      {story.decisions.map((d) => (
        <li
          key={d.id}
          className="flex flex-col gap-2.5 rounded-xl border bg-card p-4"
        >
          <div className="flex flex-wrap items-start gap-2">
            <p className="min-w-0 flex-1 text-[15px] leading-snug font-medium">
              {d.summary}
            </p>
            <Badge variant={d.status === "CONFIRMED" ? "success" : "outline"}>
              {d.status === "CONFIRMED" ? "Confirmed" : "Suggested"}
            </Badge>
          </div>
          {d.rationale && d.rationale !== d.summary && (
            <p className="line-clamp-4 text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
              {d.rationale}
            </p>
          )}
          {d.startLine && (
            <CodeReceipt
              path={file.path}
              start={d.startLine}
              end={d.endLine ?? d.startLine}
              maxLines={12}
              label={
                d.pullRequest ? `changed in PR #${d.pullRequest}` : undefined
              }
            />
          )}
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span>Source: {SOURCE_LABEL[d.source] ?? d.source}</span>
            {d.url && (
              <a
                href={d.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:text-foreground"
              >
                {d.pullRequest ? `PR #${d.pullRequest}` : "Open source"}
                <ExternalLink className="size-3" aria-hidden />
              </a>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function PrQuote({ pr }: { pr: Story["pullRequests"][number] }) {
  return (
    <figure className="rounded-xl border bg-card p-4">
      <blockquote className="flex gap-2.5 text-sm leading-relaxed">
        <Quote className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
        <span>{pr.excerpt}</span>
      </blockquote>
      <figcaption className="mt-2 pl-6.5 text-xs text-muted-foreground">
        <a
          href={pr.url ?? undefined}
          target="_blank"
          rel="noreferrer"
          className="hover:text-foreground"
        >
          PR #{pr.number} · {pr.title}
        </a>
        {pr.author ? ` · @${pr.author}` : ""}
      </figcaption>
    </figure>
  );
}

function Owners({ story }: { story: Story }) {
  if (story.owners.length === 0)
    return <Empty>No merged pull requests touching this file yet.</Empty>;
  return (
    <ul className="flex flex-wrap gap-2">
      {story.owners.map((o) => (
        <li
          key={o.login}
          className="flex items-center gap-2 rounded-full border bg-card py-1 pr-3 pl-1"
        >
          <Avatar
            name={o.login}
            src={`https://github.com/${o.login}.png?size=48`}
            className="size-6"
          />
          <span className="text-xs font-medium">@{o.login}</span>
          <span className="text-xs text-muted-foreground">
            {plural(o.pullRequests, "PR")}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Overview({
  story,
  goTo,
}: {
  story: Story;
  goTo: (t: StoryTab) => void;
}) {
  return (
    <div className="flex flex-col gap-7">
      <section className="flex flex-col gap-3">
        <SectionTitle
          icon={<Lightbulb />}
          title="Why this code exists"
          hint="From PRs, reviews and reverts, with the exact lines"
        />
        <Decisions story={story} />
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle
          icon={<Users />}
          title="Who knows this"
          hint="No blame, just context"
        />
        <Owners story={story} />
      </section>

      {story.findings.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle
            title="Cleanup"
            hint={plural(story.findings.length, "finding")}
          />
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {story.findings.map((f) => (
              <FindingItem key={f.id} finding={f} />
            ))}
          </ul>
        </section>
      )}

      {story.usedBy.length > 0 && (
        <button
          type="button"
          onClick={() => goTo("impact")}
          className="flex items-center justify-between rounded-xl border bg-card px-4 py-3 text-left text-sm transition-colors hover:bg-accent/50"
        >
          <span>
            Changing this file touches{" "}
            <span className="font-medium">
              {plural(story.usedBy.length, "file")}
            </span>{" "}
            in{" "}
            <span className="font-medium">
              {plural(story.usedByPlaces, "place")}
            </span>
            .
          </span>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            See blast radius <ChevronRight className="size-3.5" aria-hidden />
          </span>
        </button>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------- Code */

function CodeTab({ story }: { story: Story }) {
  const [selectedId, setSelectedId] = useState(story.symbols[0]?.id);
  const symbol =
    story.symbols.find((s) => s.id === selectedId) ?? story.symbols[0];
  if (!symbol)
    return (
      <div className="flex flex-col gap-3">
        <Empty>No functions, classes or types in this file.</Empty>
        <CodeReceipt
          path={story.file.path}
          start={1}
          end={Math.max(1, story.file.loc)}
          context={0}
          maxLines={60}
          highlight={false}
        />
      </div>
    );
  return (
    <div className="grid gap-4 2xl:grid-cols-[240px_minmax(0,1fr)]">
      <ul className="flex max-h-56 flex-col 2xl:max-h-[520px] gap-0.5 overflow-y-auto rounded-xl border bg-card p-1.5">
        {story.symbols.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => setSelectedId(s.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                s.id === symbol.id
                  ? "bg-brand/10 text-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              <span className="min-w-0 flex-1 truncate font-mono">
                {s.qualifiedName}
              </span>
              <span
                className="shrink-0 tabular-nums"
                title={`Used by ${plural(s.usedBy, "symbol")}`}
              >
                {s.usedBy > 0 ? plural(s.usedBy, "use") : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          <span className="font-mono text-foreground">
            {symbol.qualifiedName}
          </span>{" "}
          · {symbol.kind.toLowerCase().replace(/_/g, " ")}
          {symbol.exported ? " · exported" : ""} · used by{" "}
          {plural(symbol.usedBy, "symbol")} · uses{" "}
          {plural(symbol.uses, "symbol")}
        </p>
        <CodeReceipt
          key={symbol.id}
          path={story.file.path}
          start={symbol.startLine}
          end={symbol.endLine}
          context={0}
          maxLines={60}
          highlight={false}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ Blast radius */

function CallerCard({ caller }: { caller: Story["usedBy"][number] }) {
  const { openFile } = useExplore();
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const calls = showAll ? caller.calls : caller.calls.slice(0, 3);
  const dir = caller.path.slice(0, caller.path.lastIndexOf("/") + 1);
  const name = caller.path.slice(dir.length);
  return (
    <li className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <button
          type="button"
          onClick={() => openFile(caller.path)}
          className="min-w-0 flex-1 truncate text-left font-mono text-xs hover:underline"
          title={caller.path}
        >
          <span className="text-muted-foreground">{dir}</span>
          <span className="font-medium">{name}</span>
        </button>
        <Badge variant="brand">{plural(caller.calls.length, "call")}</Badge>
      </div>
      <ul className="divide-y">
        {calls.map((c, i) => (
          <li key={`${c.line}:${i}`} className="px-4 py-2">
            <button
              type="button"
              onClick={() => setOpen(open === i ? null : i)}
              className="flex w-full min-w-0 items-center gap-2 text-left font-mono text-xs"
              aria-expanded={open === i}
            >
              <ChevronDown
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground transition-transform",
                  open !== i && "-rotate-90",
                )}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate">
                <span>{c.symbol}</span>
                <span className="text-muted-foreground"> → </span>
                <span className="text-brand">{c.target}</span>
              </span>
              <span className="shrink-0 text-muted-foreground">L{c.line}</span>
            </button>
            {open === i && (
              <CodeReceipt
                path={caller.path}
                start={c.line}
                context={3}
                className="mt-2"
              />
            )}
          </li>
        ))}
      </ul>
      {caller.calls.length > 3 && (
        <button
          type="button"
          onClick={() => setShowAll(!showAll)}
          className="w-full border-t px-4 py-2 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {showAll ? "Show less" : `Show ${caller.calls.length - 3} more`}
        </button>
      )}
    </li>
  );
}

function Impact({ story }: { story: Story }) {
  const { openFile } = useExplore();
  const [depsOpen, setDepsOpen] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <SectionTitle
          title="What breaks if you change this"
          hint={
            story.usedBy.length
              ? `${plural(story.usedBy.length, "file")} · ${plural(story.usedByPlaces, "call site")}`
              : undefined
          }
        />
        {story.usedBy.length === 0 ? (
          <Empty>
            Nothing in other files calls into this file. Changes stay local.
          </Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {story.usedBy.map((caller) => (
              <CallerCard key={caller.path} caller={caller} />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setDepsOpen(!depsOpen)}
          className="flex w-fit items-center gap-1.5 text-sm font-medium"
          aria-expanded={depsOpen}
        >
          <ChevronDown
            className={cn(
              "size-4 text-muted-foreground transition-transform",
              !depsOpen && "-rotate-90",
            )}
            aria-hidden
          />
          Depends on
          <span className="text-xs font-normal text-muted-foreground">
            {plural(story.imports.length, "file")}
          </span>
        </button>
        {depsOpen &&
          (story.imports.length === 0 ? (
            <Empty>This file imports nothing else from the repository.</Empty>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border bg-card">
              {story.imports.map((path) => (
                <li key={path}>
                  <button
                    type="button"
                    onClick={() => openFile(path)}
                    className="block w-full truncate px-4 py-2 text-left font-mono text-xs text-muted-foreground hover:text-foreground"
                    title={path}
                  >
                    {path}
                  </button>
                </li>
              ))}
            </ul>
          ))}
      </section>
    </div>
  );
}

/* ----------------------------------------------------------------- History */

function HistoryTab({ story }: { story: Story }) {
  if (story.pullRequests.length === 0)
    return (
      <Empty>No pull requests touching this file have been synced yet.</Empty>
    );
  return (
    <ol className="relative flex flex-col gap-4 border-l pl-5">
      {story.pullRequests.map((pr) => (
        <li key={pr.number} className="relative">
          <span
            aria-hidden
            className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-background bg-brand"
          />
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <a
              href={pr.url ?? undefined}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-muted-foreground hover:text-foreground"
            >
              #{pr.number}
            </a>
            <span className="font-medium">{pr.title}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {pr.author ? `@${pr.author}` : "unknown author"}
            {pr.mergedAt
              ? ` · merged ${relativeTime(pr.mergedAt)}`
              : ` · ${pr.state.toLowerCase()}`}
          </p>
          {pr.excerpt && (
            <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
              {pr.excerpt}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------- Story */

/**
 * Everything Synapse knows about one file: why it is the way it is (with the
 * exact lines as receipts), who knows it, what breaks if it changes, and its
 * history.
 */
export function FileStory({ story }: { story: Story }) {
  const { githubBlob } = useExplore();
  const [tab, setTab] = useState<StoryTab>("overview");
  const { file } = story;
  const dir = file.path.slice(0, file.path.lastIndexOf("/") + 1);
  const name = file.path.slice(dir.length);

  const tabs: { value: StoryTab; label: string; count?: number }[] = [
    {
      value: "overview",
      label: "Overview",
      count: story.decisions.length || undefined,
    },
    { value: "code", label: "Code", count: story.symbols.length || undefined },
    {
      value: "impact",
      label: "Blast radius",
      count: story.usedBy.length || undefined,
    },
    {
      value: "history",
      label: "History",
      count: story.pullRequests.length || undefined,
    },
  ];

  const stats = [
    { value: file.loc, label: "lines" },
    {
      value: story.usedBy.length,
      label:
        story.usedBy.length === 1 ? "file depends on it" : "files depend on it",
    },
    {
      value: story.pullRequests.length,
      label:
        story.pullRequests.length === 1 ? "PR changed it" : "PRs changed it",
    },
    { value: story.findings.length, label: "to clean up" },
  ];

  return (
    <div className="flex flex-col">
      {/* Stays pinned while the story scrolls inside its pane. */}
      <header className="sticky top-0 z-10 flex flex-col gap-3 border-b rounded-t-xl bg-card px-5 pt-5">
        <div className="flex items-start gap-3">
          <h2 className="min-w-0 flex-1 font-mono text-[15px] break-words">
            <span className="text-muted-foreground">{dir}</span>
            <wbr />
            <span className="font-semibold">{name}</span>
          </h2>
          {githubBlob && (
            <a
              href={`${githubBlob}/${file.path}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="size-3.5" aria-hidden />
              GitHub
            </a>
          )}
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {stats.map((st) => (
            <li key={st.label}>
              <span className="font-medium text-foreground tabular-nums">
                {st.value.toLocaleString()}
              </span>{" "}
              {st.label}
            </li>
          ))}
        </ul>
        <div
          className="flex gap-1 overflow-x-auto [scrollbar-width:none]"
          role="tablist"
        >
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => setTab(t.value)}
              className={cn(
                "-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors",
                tab === t.value
                  ? "border-brand font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.value === "history" && (
                <GitPullRequest className="size-3.5" aria-hidden />
              )}
              {t.label}
              {t.count !== undefined && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </header>

      <div className="px-5 py-5">
        {tab === "overview" && <Overview story={story} goTo={setTab} />}
        {tab === "code" && <CodeTab story={story} />}
        {tab === "impact" && <Impact story={story} />}
        {tab === "history" && <HistoryTab story={story} />}
      </div>
    </div>
  );
}
