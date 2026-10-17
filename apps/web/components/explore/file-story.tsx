"use client";

import type { ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ExternalLink,
  GitPullRequest,
  Lightbulb,
  Users,
} from "lucide-react";

import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { FileStory as Story } from "@/lib/explore";
import { relativeTime } from "@/lib/format";

import { FindingItem } from "./finding-item";

function Section({
  title,
  icon,
  hint,
  children,
}: {
  title: string;
  icon?: ReactNode;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium [&_svg]:size-4 [&_svg]:text-muted-foreground">
          {icon}
          {title}
        </h3>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
    {children}
  </p>
);

const SOURCE_LABEL: Record<string, string> = {
  PULL_REQUEST: "From PR",
  REVIEW_COMMENT: "From review",
  REVERT: "Revert",
  ISSUE: "From issue",
  COMMIT: "From commit",
  CONFIRMED_NOTE: "Confirmed note",
};

/**
 * Everything Synapse knows about one file: why it is the way it is, who
 * knows it, what uses it, what to clean up, and its recent history.
 */
export function FileStory({
  story,
  githubUrl,
  onOpenFile,
}: {
  story: Story;
  /** https://github.com/owner/repo/blob/<sha> */
  githubUrl: string | null;
  onOpenFile: (path: string) => void;
}) {
  const { file } = story;
  const lineUrl = (start?: number | null, end?: number | null) =>
    githubUrl
      ? `${githubUrl}/${file.path}${start ? `#L${start}${end && end !== start ? `-L${end}` : ""}` : ""}`
      : null;

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-col gap-2 border-b pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 truncate font-mono text-sm font-medium">
            {file.path}
          </h2>
          {lineUrl() && (
            <a
              href={lineUrl() as string}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="size-3.5" aria-hidden />
              GitHub
            </a>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {file.language} · {file.loc.toLocaleString()} lines · {file.symbols}{" "}
          symbols · used by {story.importedBy.length} files
        </p>
      </header>

      <Section
        title="Why this code exists"
        icon={<Lightbulb />}
        hint="Decisions from PRs, reviews and reverts"
      >
        {story.decisions.length === 0 ? (
          <Empty>
            No recorded reasons for this file yet. They come from pull request
            descriptions and review discussions as history syncs.
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {story.decisions.map((d) => (
              <li key={d.id} className="rounded-lg border bg-card p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{d.summary}</p>
                  <Badge
                    variant={d.status === "CONFIRMED" ? "success" : "outline"}
                  >
                    {d.status === "CONFIRMED" ? "Confirmed" : "Suggested"}
                  </Badge>
                  <Badge variant="brand">
                    {SOURCE_LABEL[d.source] ?? d.source}
                  </Badge>
                </div>
                {d.rationale && (
                  <p className="mt-1.5 line-clamp-4 text-sm whitespace-pre-line text-muted-foreground">
                    {d.rationale}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-3 font-mono text-xs text-muted-foreground">
                  {d.startLine && (
                    <a
                      href={lineUrl(d.startLine, d.endLine) ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-foreground"
                    >
                      L{d.startLine}
                      {d.endLine && d.endLine !== d.startLine
                        ? `–${d.endLine}`
                        : ""}
                    </a>
                  )}
                  {d.url && (
                    <a
                      href={d.url}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-foreground"
                    >
                      {d.pullRequest ? `PR #${d.pullRequest}` : "Source"} ↗
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Who knows this"
        icon={<Users />}
        hint="No blame, just context"
      >
        {story.owners.length === 0 ? (
          <Empty>No merged pull requests touching this file yet.</Empty>
        ) : (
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
                  {o.pullRequests} PR{o.pullRequests === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {story.findings.length > 0 && (
        <Section title="Cleanup" hint={`${story.findings.length} findings`}>
          <ul className="divide-y rounded-lg border bg-card">
            {story.findings.map((f) => (
              <FindingItem key={f.id} finding={f} />
            ))}
          </ul>
        </Section>
      )}

      <div className="grid gap-7 lg:grid-cols-2">
        <Section title="Used by" icon={<ArrowDownLeft />} hint="Blast radius">
          {story.usedBy.length === 0 ? (
            <Empty>Nothing in other files calls into this file.</Empty>
          ) : (
            <ul className="flex flex-col gap-1">
              {story.usedBy.slice(0, 20).map((c, i) => (
                <li key={`${c.path}:${c.line}:${i}`} className="text-xs">
                  <button
                    type="button"
                    onClick={() => onOpenFile(c.path)}
                    className="block w-full min-w-0 text-left font-mono text-muted-foreground hover:text-foreground"
                  >
                    <span className="block truncate">
                      <span className="text-foreground">{c.symbol}</span> →{" "}
                      {c.target}
                    </span>
                    <span className="block truncate">
                      {c.path}:{c.line}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Uses" icon={<ArrowUpRight />}>
          {story.imports.length === 0 ? (
            <Empty>This file imports nothing else from the repository.</Empty>
          ) : (
            <ul className="flex flex-col gap-1">
              {story.imports.map((path) => (
                <li key={path}>
                  <button
                    type="button"
                    onClick={() => onOpenFile(path)}
                    className="block w-full truncate text-left font-mono text-xs text-muted-foreground hover:text-foreground"
                    title={path}
                  >
                    {path}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Section title="Symbols" hint={`${story.symbols.length}`}>
        {story.symbols.length === 0 ? (
          <Empty>No functions, classes or types in this file.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-xs">
              <thead className="bg-card text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Kind</th>
                  <th className="px-3 py-2 font-medium">Lines</th>
                  <th className="px-3 py-2 text-right font-medium">Used by</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {story.symbols.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-1.5 font-mono">
                      {s.qualifiedName}
                      {s.exported && (
                        <span className="ml-2 text-[10px] text-muted-foreground">
                          export
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-muted-foreground">
                      {s.kind.toLowerCase().replace("_", " ")}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-muted-foreground">
                      {lineUrl(s.startLine, s.endLine) ? (
                        <a
                          href={lineUrl(s.startLine, s.endLine) as string}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:text-foreground"
                        >
                          {s.startLine}–{s.endLine}
                        </a>
                      ) : (
                        `${s.startLine}–${s.endLine}`
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right">{s.usedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Recent changes" icon={<GitPullRequest />}>
        {story.pullRequests.length === 0 ? (
          <Empty>
            No pull requests touching this file have been synced yet.
          </Empty>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {story.pullRequests.map((pr) => (
              <li key={pr.number} className="flex items-baseline gap-2 text-xs">
                <a
                  href={pr.url ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-muted-foreground hover:text-foreground"
                >
                  #{pr.number}
                </a>
                <span className="min-w-0 flex-1 truncate">{pr.title}</span>
                <span className="shrink-0 text-muted-foreground">
                  {pr.author ? `@${pr.author}` : ""}
                  {pr.mergedAt
                    ? ` · merged ${relativeTime(pr.mergedAt)}`
                    : ` · ${pr.state.toLowerCase()}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
