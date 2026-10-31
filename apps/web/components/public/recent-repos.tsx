"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { surface } from "@/components/landing/surface";
import { relativeTime } from "@/lib/format";
import { publicRepoPath } from "@/lib/public-repos";
import {
  clearRecentRepos,
  onRecentReposChange,
  readRecentRepos,
  type RecentRepo,
} from "@/lib/recent-repos";
import { cn } from "@/lib/utils";

/**
 * Repos this browser opened lately. Stored only on this device, so visitors
 * never see each other's history; hidden when there is none.
 */
export function RecentRepos() {
  const [repos, setRepos] = useState<RecentRepo[]>([]);

  useEffect(() => {
    const load = () => setRepos(readRecentRepos());
    load();
    return onRecentReposChange(load);
  }, []);

  if (!repos.length) return null;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-sm font-medium text-muted-foreground">
          Your recent repos
        </h2>
        <button
          type="button"
          onClick={clearRecentRepos}
          className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Clear
        </button>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {repos.map((r) => (
          <li key={`${r.owner}/${r.name}`}>
            <Link
              href={publicRepoPath(r.owner, r.name)}
              className={cn(surface, "flex h-full flex-col gap-1.5 p-4")}
            >
              <span className="truncate font-mono text-sm">
                <span className="text-muted-foreground">{r.owner}/</span>
                {r.name}
              </span>
              {r.description && (
                <span className="line-clamp-2 text-xs text-muted-foreground">
                  {r.description}
                </span>
              )}
              <span className="mt-auto pt-1 text-[11px] text-zinc-500">
                opened {relativeTime(r.visitedAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-zinc-500">
        Only you can see this list. It&apos;s saved in this browser, not on our
        servers.
      </p>
    </section>
  );
}
