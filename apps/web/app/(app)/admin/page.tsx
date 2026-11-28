"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  adminApi,
  type AdminStats,
  type CountWindow,
  type PrFlagRate,
  type ReferralRow,
} from "@/lib/admin";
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
          <PublicPages p={s.publicPages} />
          <PrFlags rows={s.prFlags ?? []} />
          <Referrals rows={s.referrals ?? []} />
          <WarmUp />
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

/** asksynapse.in/github: opens, questions, 👍/👎 and where visitors come from. */
function PublicPages({ p }: { p: AdminStats["publicPages"] }) {
  const votes = p.thumbsUp + p.thumbsDown;
  return (
    <>
      <h2 className="pt-2 text-lg font-semibold tracking-tight">
        Public repo pages
      </h2>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat
          label="Page opens"
          value={p.opens.total}
          sub={windowSub(p.opens)}
        />
        <Stat
          label="Questions asked"
          value={p.questions.total}
          sub={windowSub(p.questions)}
        />
        <Stat
          label="Visitors this week"
          value={p.visitorsWeek}
          sub={`AI-checked ${p.aiCheckedWeek}% of this week's questions`}
        />
        <Stat
          label="Right code? (👍 / 👎)"
          value={votes ? `${Math.round((100 * p.thumbsUp) / votes)}%` : "–"}
          sub={`${p.thumbsUp} 👍 · ${p.thumbsDown} 👎`}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="gap-3 p-5">
          <h3 className="text-sm font-semibold">Most opened this week</h3>
          <List
            rows={p.topRepos.map((r) => [r.repo, r.opens])}
            empty="No opens yet."
          />
        </Card>
        <Card className="gap-3 p-5">
          <h3 className="text-sm font-semibold">Where visitors came from</h3>
          <List
            rows={p.sources.map((r) => [r.source, r.visitors])}
            empty="No visits yet."
          />
        </Card>
      </div>
      <Card className="gap-3 p-5">
        <h3 className="text-sm font-semibold">Latest questions</h3>
        {p.recentQuestions.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet.</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {p.recentQuestions.map((r, i) => (
              <li key={i} className="flex flex-col gap-0.5 py-2">
                <span>
                  {r.vote === 1 ? "👍 " : r.vote === -1 ? "👎 " : ""}
                  {r.question}
                </span>
                <span className="text-xs text-muted-foreground">
                  {r.repo} · {r.topFile ?? "no answer"} ·{" "}
                  {r.aiStatus === "checked"
                    ? "AI-checked"
                    : `engine (${r.aiStatus ?? "?"})`}{" "}
                  · {relativeTime(r.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** Creator links (?ref=…): signups, paying workspaces and what each creator is owed. */
function Referrals({ rows }: { rows: ReferralRow[] }) {
  const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  return (
    <Card className="gap-3 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-sm font-semibold">Creator links</h2>
        <p className="text-xs text-muted-foreground">
          Share asksynapse.in/?ref=name. A creator shows up here after their
          first signup. Share = 20% of what their referrals paid.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No referred signups yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 pr-3 font-normal">Creator</th>
                <th className="py-1.5 pr-3 text-right font-normal">Visitors</th>
                <th className="py-1.5 pr-3 text-right font-normal">Signups</th>
                <th className="py-1.5 pr-3 text-right font-normal">Paying</th>
                <th className="py-1.5 pr-3 text-right font-normal">Revenue</th>
                <th className="py-1.5 text-right font-normal">Share owed</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.ref}>
                  <td className="py-2 pr-3 font-mono text-xs">{r.ref}</td>
                  <td className="py-2 pr-3 text-right">{r.visitors}</td>
                  <td className="py-2 pr-3 text-right">{r.signups}</td>
                  <td className="py-2 pr-3 text-right">{r.payingWorkspaces}</td>
                  <td className="py-2 pr-3 text-right">{inr(r.revenueInr)}</td>
                  <td className="py-2 text-right font-medium">
                    {inr(r.shareInr)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const FLAG_LABEL: Record<string, string> = {
  broken_call: "Call the new signature breaks",
  removed_used: "Removed but still used",
  fixed_before: "Fixed before (re-read)",
  duplicate: "Duplicate of existing code",
  n_plus_one: "Call inside a loop",
  unused_export: "New export nothing uses",
  existing_dead_code: "Cleanup nearby",
};

/** Acted-on tracking: do people do something about what the PR bot shows? */
function PrFlags({ rows }: { rows: PrFlagRate[] }) {
  return (
    <Card className="gap-3 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-sm font-semibold">
          PR bot: are people acting on it? (90 days)
        </h2>
        <p className="text-xs text-muted-foreground">
          Acted = fixed (the bot stopped raising it) or, for &quot;fixed
          before&quot; and cleanup, the file changed in a later push. Ignored =
          still open when the PR merged or closed. Rate = acted / (acted +
          ignored). Under ~40% after a few weeks: quiet that check down.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No flags raised yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 pr-3 font-normal">Check</th>
                <th className="py-1.5 pr-3 text-right font-normal">Raised</th>
                <th className="py-1.5 pr-3 text-right font-normal">Acted</th>
                <th className="py-1.5 pr-3 text-right font-normal">Ignored</th>
                <th className="py-1.5 pr-3 text-right font-normal">Open</th>
                <th className="py-1.5 text-right font-normal">Acted-on rate</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.kind}>
                  <td className="py-2 pr-3">{FLAG_LABEL[r.kind] ?? r.kind}</td>
                  <td className="py-2 pr-3 text-right">{r.raised}</td>
                  <td className="py-2 pr-3 text-right">{r.acted}</td>
                  <td className="py-2 pr-3 text-right">{r.ignored}</td>
                  <td className="py-2 pr-3 text-right">{r.open}</td>
                  <td className="py-2 text-right font-medium">
                    {r.actedRate === null
                      ? "–"
                      : `${Math.round(r.actedRate * 100)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function List({ rows, empty }: { rows: [string, number][]; empty: string }) {
  if (!rows.length)
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {rows.map(([label, n]) => (
        <li key={label} className="flex justify-between gap-3">
          <span className="truncate font-mono text-xs">{label}</span>
          <span className="text-muted-foreground">{n}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Before a launch: scan the repos visitors will try first, so their first
 * answer is instant. Leave the box empty for the built-in popular list.
 */
function WarmUp() {
  const [list, setList] = useState("");
  const warm = useMutation({
    mutationFn: () =>
      adminApi.warm(
        list
          .split(/[\s,]+/)
          .map((r) => r.trim())
          .filter(Boolean),
      ),
  });
  return (
    <Card className="gap-3 p-5">
      <div>
        <h3 className="text-sm font-semibold">Warm up public repos</h3>
        <p className="text-xs text-muted-foreground">
          Scans repos ahead of a launch so visitors get instant answers. Empty:
          20 popular repos (Flask, Express, FastAPI, Zod…). Big repos are
          skipped.
        </p>
      </div>
      <textarea
        value={list}
        onChange={(e) => setList(e.target.value)}
        placeholder="owner/name, one per line (optional)"
        rows={3}
        className="rounded-md border bg-transparent p-2 font-mono text-xs"
      />
      <div>
        <Button onClick={() => warm.mutate()} disabled={warm.isPending}>
          {warm.isPending ? "Starting scans…" : "Warm up"}
        </Button>
      </div>
      {warm.isError && (
        <p className="text-sm text-destructive">{errorMessage(warm.error)}</p>
      )}
      {warm.data && (
        <ul className="flex flex-col gap-1 text-xs">
          {warm.data.map((r) => (
            <li key={r.repo} className="flex justify-between gap-3">
              <span className="font-mono">{r.repo}</span>
              <span
                className={
                  r.status === "skipped"
                    ? "text-warning"
                    : "text-muted-foreground"
                }
                title={r.error}
              >
                {r.status === "skipped"
                  ? `skipped: ${r.error ?? ""}`
                  : r.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
