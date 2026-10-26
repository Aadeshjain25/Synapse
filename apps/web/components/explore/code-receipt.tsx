"use client";

import { Fragment, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { exploreApi, exploreKeys } from "@/lib/explore";
import { cn } from "@/lib/utils";

import { useExplore } from "./explore-context";

const KEYWORDS =
  /\b(async|await|break|case|catch|class|const|continue|default|delete|else|enum|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|private|protected|public|readonly|return|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|yield)\b/;

/** Tiny highlighter: comments, strings and keywords. Enough to read code at a glance. */
function tint(line: string): ReactNode {
  const parts: ReactNode[] = [];
  const pattern =
    /(\/\/.*$|\/\*.*?\*\/|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|\b[A-Za-z_$][\w$]*\b)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(line))) {
    if (match.index > last) parts.push(line.slice(last, match.index));
    const token = match[0];
    const className =
      token.startsWith("//") || token.startsWith("/*")
        ? "text-zinc-500"
        : /^['"`]/.test(token)
          ? "text-emerald-300/90"
          : KEYWORDS.test(token) && KEYWORDS.exec(token)?.[0] === token
            ? "text-violet-300"
            : /^[A-Z]/.test(token)
              ? "text-sky-300/90"
              : null;
    parts.push(
      className ? (
        <span key={key++} className={className}>
          {token}
        </span>
      ) : (
        <Fragment key={key++}>{token}</Fragment>
      ),
    );
    last = match.index + token.length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts;
}

/**
 * A code receipt: the exact lines, read from GitHub at the scanned commit,
 * with the cited range highlighted and line numbers that link to GitHub.
 */
export function CodeReceipt({
  path,
  start,
  end,
  context = 2,
  maxLines = 16,
  label,
  highlight = true,
  className,
}: {
  path: string;
  start: number;
  end?: number;
  /** Lines shown around the cited range. */
  context?: number;
  maxLines?: number;
  /** Shown on the right of the header, e.g. "cited by PR #12". */
  label?: string;
  /** Highlight the cited range (off when showing a whole symbol). */
  highlight?: boolean;
  className?: string;
}) {
  const { workspaceId, repositoryId, commitSha, githubBlob, loadSource } =
    useExplore();
  const source = useQuery({
    queryKey: exploreKeys.source(repositoryId, commitSha ?? "", path),
    queryFn: () =>
      loadSource
        ? loadSource(path)
        : exploreApi.source(workspaceId, repositoryId, path),
    staleTime: Infinity,
    enabled: !!commitSha,
  });

  const last = Math.max(end ?? start, start);
  const from = Math.max(1, start - context);
  const to = Math.min(last + context, from + maxLines - 1);
  const truncated = last + context > to;
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  const file = path.slice(dir.length);
  const link = githubBlob
    ? `${githubBlob}/${path}#L${start}${last !== start ? `-L${last}` : ""}`
    : null;

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border bg-background font-mono text-[12px]",
        className,
      )}
    >
      <div className="flex items-center gap-2 border-b px-3 py-2 text-[11px] text-muted-foreground">
        <span className="min-w-0 truncate">
          {dir}
          <span className="text-foreground">{file}</span>
          <span className="ml-1.5">
            L{start}
            {last !== start ? `–${last}` : ""}
          </span>
        </span>
        {label && <span className="ml-auto shrink-0">{label}</span>}
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "inline-flex shrink-0 items-center gap-1 hover:text-foreground",
              !label && "ml-auto",
            )}
            aria-label="Open these lines on GitHub"
          >
            <ExternalLink className="size-3" aria-hidden />
          </a>
        )}
      </div>
      {source.isPending ? (
        <div className="flex flex-col gap-1.5 p-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-3 w-full" />
          ))}
        </div>
      ) : source.isError ? (
        <p className="px-3 py-2.5 text-[11px] text-muted-foreground">
          Couldn&apos;t load the code from GitHub right now.
        </p>
      ) : (
        <div className="scroll-thin overflow-x-auto py-1.5">
          {source.data.lines.slice(from - 1, to).map((text, i) => {
            const n = from + i;
            const hot = highlight && n >= start && n <= last;
            return (
              <div
                key={n}
                className="relative flex min-w-max pr-4 leading-[20px]"
              >
                {hot && (
                  <span
                    aria-hidden
                    className="absolute inset-0 bg-brand/[0.13] shadow-[inset_2px_0_0_var(--brand)]"
                  />
                )}
                <span className="relative w-11 shrink-0 pr-3 text-right text-zinc-600 select-none">
                  {n}
                </span>
                <span className="relative whitespace-pre text-zinc-300">
                  {tint(text)}
                </span>
              </div>
            );
          })}
          {truncated && (
            <p className="px-3 pt-1 text-[11px] text-muted-foreground">
              … {last + context - to} more lines
              {link && (
                <>
                  {" "}
                  ·{" "}
                  <a
                    href={link}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-foreground"
                  >
                    view on GitHub
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
