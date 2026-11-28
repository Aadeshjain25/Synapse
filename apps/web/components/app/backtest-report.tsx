"use client";

import { useQuery } from "@tanstack/react-query";
import { History, Loader2 } from "lucide-react";

import { EmptyState } from "@/components/app/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import {
  backtestApi,
  backtestKeys,
  type BacktestExample,
} from "@/lib/backtest";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-background/40 px-3 py-2.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      <span className="text-[11px] text-muted-foreground">{hint}</span>
    </div>
  );
}

function ChangeLink({
  title,
  pr,
  htmlUrl,
}: {
  title: string;
  pr: number | null;
  htmlUrl: string | null;
}) {
  if (pr && htmlUrl)
    return (
      <a
        href={`${htmlUrl}/pull/${pr}`}
        target="_blank"
        rel="noreferrer"
        className="hover:text-brand hover:underline"
      >
        {title} <span className="text-muted-foreground">#{pr}</span>
      </a>
    );
  return <span>{title}</span>;
}

function Examples({
  title,
  items,
  htmlUrl,
  pathsLabel,
}: {
  title: string;
  items: BacktestExample[];
  htmlUrl: string | null;
  pathsLabel: string;
}) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="flex flex-col gap-2">
        {items.map((e) => (
          <li
            key={`${e.at}-${e.title}`}
            className="flex flex-col gap-1 rounded-lg border bg-background/40 px-3 py-2.5 text-sm"
          >
            <ChangeLink title={e.title} pr={e.pr} htmlUrl={htmlUrl} />
            <span className="text-[11px] text-muted-foreground">
              {day(e.at)} · {pathsLabel}{" "}
              <span className="font-mono">{e.paths.join(", ")}</span>
            </span>
            <span className="text-xs">
              <span className="text-muted-foreground">
                Fixed {day(e.fix.at)}:{" "}
              </span>
              <ChangeLink title={e.fix.title} pr={e.fix.pr} htmlUrl={htmlUrl} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Would have warned": the fixed-before warning replayed on this repo's own
 * history. Shows false alarms and misses next to the catches, and leads with
 * the comparison (flagged vs not), because in a busy repo most files get
 * fixed again sooner or later.
 */
export function BacktestReport({
  workspaceId,
  repositoryId,
  htmlUrl,
}: {
  workspaceId: string;
  repositoryId: string;
  htmlUrl: string | null;
}) {
  const report = useQuery({
    queryKey: backtestKeys.report(workspaceId, repositoryId),
    queryFn: () => backtestApi.get(workspaceId, repositoryId),
    staleTime: 5 * 60_000,
  });

  if (report.isPending)
    return (
      <div className="flex flex-col gap-3 p-1">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Replaying your history…
        </p>
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (report.isError)
    return (
      <p className="text-sm text-destructive">{errorMessage(report.error)}</p>
    );

  const r = report.data;
  if (r.status === "not-enough-history")
    return (
      <EmptyState
        icon={<History />}
        title="Not enough history yet"
        description={`Synapse needs at least ${r.needed} merged changes that are more than 60 days old, with 60 days of history before them. It found ${r.scored}${r.oldest ? `; synced history starts ${day(r.oldest)}` : ""}. Sync history, or check back as it grows.`}
      />
    );

  const unflagged = r.scored - r.flagged;
  const ratio =
    r.unflaggedFixRate > 0 ? r.flaggedFixRate / r.unflaggedFixRate : null;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-medium">
          Where would Synapse have warned you?
        </h2>
        <p className="text-sm text-muted-foreground">
          We replayed {r.scored} merged changes from {day(r.from)} to{" "}
          {day(r.to)}. For each one, using only the history before it, Synapse
          checked whether it touched a file that needed 2 or more bug fixes in
          the 6 months before. Then we looked at the next 60 days.
        </p>
      </div>

      {r.flagged > 0 && unflagged > 0 && (
        <div className="flex flex-col gap-1 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm">
          <p>
            {ratio !== null && ratio >= 1.2 ? (
              <>
                Files Synapse warned about needed bug fixes{" "}
                <strong>{ratio.toFixed(1)}x as often</strong> as the rest.
              </>
            ) : (
              <>
                In this repository, files Synapse warned about did not need
                fixes clearly more often than the rest.
              </>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {pct(r.flaggedFixRate)} of warned changes were followed by a bug fix
            in the same file within 60 days, vs {pct(r.unflaggedFixRate)} of the
            others. Files that change a lot also get fixed a lot, so part of
            this gap is how busy a file is.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat
          label="Warned"
          value={`${r.flagged} of ${r.scored}`}
          hint="changes Synapse would have warned on"
        />
        <Stat
          label="Then the file needed a fix"
          value={String(r.caught)}
          hint="warned, and a warned file was fixed within 60 days"
        />
        <Stat
          label="False alarms"
          value={String(r.falseAlarms)}
          hint="warned, but no fix followed in those files"
        />
        <Stat
          label="Missed"
          value={String(r.missed)}
          hint="no warning, but one of its files was fixed within 60 days"
        />
      </div>

      <Examples
        title="Warned, then the file needed a fix"
        items={r.caughtExamples}
        htmlUrl={htmlUrl}
        pathsLabel="warned on"
      />
      <Examples
        title="No warning, but the file needed a fix"
        items={r.missedExamples}
        htmlUrl={htmlUrl}
        pathsLabel="later fixed in"
      />

      <p className="text-[11px] text-muted-foreground">
        A later fix in the same file doesn&apos;t prove this change caused the
        bug. Based on the pull requests and commits Synapse has synced for this
        repository.
      </p>
    </div>
  );
}
