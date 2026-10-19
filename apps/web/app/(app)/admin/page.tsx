"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { adminApi, type CountWindow } from "@/lib/admin";
import { ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/format";
import { formatInr } from "@/lib/plans";

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string | number;
  sub?: string;
}) {
  return (
    <Card className="gap-1 p-5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-display text-3xl font-semibold tracking-tight">
        {typeof value === "number" ? value.toLocaleString("en-IN") : value}
      </span>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </Card>
  );
}

const windowSub = (w: CountWindow) => `+${w.day} today · +${w.week} this week`;

/** Founder numbers. The API only answers for ADMIN_EMAILS. */
export default function AdminPage() {
  const q = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: adminApi.stats,
    retry: false,
  });

  if (q.error instanceof ApiError && q.error.status === 403) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-24 text-center">
        <h1 className="text-2xl font-semibold">Admins only</h1>
        <p className="text-sm text-muted-foreground">
          This page is for the Synapse team.
        </p>
        <Link href="/workspaces" className="text-sm underline">
          Back to your workspace
        </Link>
      </main>
    );
  }

  const s = q.data;
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-10">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Numbers</h1>
          <p className="text-sm text-muted-foreground">
            {s
              ? `Updated ${relativeTime(s.generatedAt)}`
              : "Signups, scans, briefs and revenue."}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => void q.refetch()}
          disabled={q.isFetching}
        >
          <RefreshCw
            className={q.isFetching ? "animate-spin" : undefined}
            aria-hidden
          />
          Refresh
        </Button>
      </div>

      {q.isError && (
        <p className="text-sm text-destructive">{errorMessage(q.error)}</p>
      )}
      {q.isPending && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      )}

      {s && (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat
              label="Users"
              value={s.users.total}
              sub={windowSub(s.users)}
            />
            <Stat
              label="Workspaces"
              value={s.workspaces.total}
              sub={windowSub(s.workspaces)}
            />
            <Stat
              label="Repositories"
              value={s.repositories.total}
              sub={windowSub(s.repositories)}
            />
            <Stat
              label="AI connected (users)"
              value={s.aiConnectedUsers}
              sub="used a token or signed in an app"
            />
            <Stat
              label="Scans this week"
              value={s.scans.succeeded}
              sub={`${s.scans.failed} failed · ${s.scans.running} queued/running`}
            />
            <Stat label="Briefs this month" value={s.briefsThisMonth} />
            <Stat
              label="Revenue this month"
              value={formatInr(s.revenueThisMonthInr)}
              sub={`${s.paymentsThisMonth} payments`}
            />
            <Stat
              label="Paying workspaces"
              value={s.plans.pro + s.plans.team + s.plans.growth}
              sub={`Pro ${s.plans.pro} · Team ${s.plans.team} · Growth ${s.plans.growth}`}
            />
          </div>
          <Card className="gap-1 p-5 text-sm">
            <span className="text-xs text-muted-foreground">
              Plans in effect
            </span>
            <span>
              Trial {s.plans.trial} · Free {s.plans.free} · Pro {s.plans.pro} ·
              Team {s.plans.team} · Growth {s.plans.growth}
            </span>
          </Card>
          <Card className="gap-3 p-5">
            <h2 className="text-sm font-semibold">
              Scan failures this week ({s.recentFailures.length})
            </h2>
            {s.recentFailures.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="flex flex-col divide-y text-sm">
                {s.recentFailures.map((f, i) => (
                  <li key={i} className="flex flex-col gap-0.5 py-2">
                    <span className="font-medium">
                      {f.repository}{" "}
                      <span className="font-normal text-muted-foreground">
                        · {relativeTime(f.at)}
                      </span>
                    </span>
                    <span className="text-muted-foreground">{f.error}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </main>
  );
}
