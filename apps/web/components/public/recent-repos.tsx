"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { surface } from "@/components/landing/surface";
import { relativeTime } from "@/lib/format";
import { publicApi, publicKeys, publicRepoPath } from "@/lib/public-repos";
import { cn } from "@/lib/utils";

/** Repositories people explored lately; hidden until there are some. */
export function RecentRepos() {
  const recent = useQuery({
    queryKey: publicKeys.recent,
    queryFn: publicApi.recent,
    staleTime: 60_000,
    retry: false,
  });
  if (!recent.data?.length) return null;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-sm font-medium text-muted-foreground">
        Recently explored
      </h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {recent.data.map((r) => (
          <li key={r.fullName}>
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
              {r.scannedAt && (
                <span className="mt-auto pt-1 text-[11px] text-zinc-500">
                  mapped {relativeTime(r.scannedAt)}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
