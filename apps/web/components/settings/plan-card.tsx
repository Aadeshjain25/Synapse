"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Minus } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { billingApi, openCheckout } from "@/lib/billing";
import { errorMessage } from "@/lib/errors";
import {
  clampSeats,
  daysLeft,
  formatInr,
  PLAN_NAME,
  PLANS,
  type PlanId,
  planKeys,
  plansApi,
  teamPriceInr,
  upgradeMailto,
  type PlanSummary,
} from "@/lib/plans";
import { SeatPicker } from "@/components/landing/team-seats";
import { cn } from "@/lib/utils";

function Meter({
  label,
  used,
  limit,
  hint,
  neutral = false,
}: {
  label: string;
  used: number;
  limit: number;
  hint?: string;
  /** A full bar is expected here (e.g. "just you" on a 1-seat plan). */
  neutral?: boolean;
}) {
  const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="font-mono text-xs text-muted-foreground">
          {used.toLocaleString("en-IN")} / {limit.toLocaleString("en-IN")}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuenow={used}
        aria-valuemin={0}
        aria-valuemax={limit}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width]",
            neutral
              ? "bg-brand"
              : pct >= 100
                ? "bg-destructive"
                : pct >= 80
                  ? "bg-amber-500"
                  : "bg-brand",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

function headline(p: PlanSummary): string {
  if (p.trial && p.trialEndsAt) {
    const d = daysLeft(p.trialEndsAt);
    return `You're trying Team free: ${d} ${d === 1 ? "day" : "days"} left. Just you? Buy Pro. A team? Buy Team. Otherwise the workspace moves to Free.`;
  }
  if (!p.trial && p.plan !== "FREE" && p.paidUntil) {
    const until = new Date(p.paidUntil).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const next = p.scheduled
      ? ` ${planWithSeats(p.scheduled.plan, p.scheduled.seats)} starts after that.`
      : "";
    return `You're on ${planWithSeats(p.plan, p.seats)}, paid until ${until}.${next}`;
  }
  if (p.plan === "FREE")
    return "1 developer, 1 private repository, 2 public repositories with the PR bot, and 50 briefs a month. Go Pro for yourself, or Team for your team.";
  return `You're on ${PLAN_NAME[p.plan]}. Thanks for supporting Synapse.`;
}

function planWithSeats(plan: PlanId, seats: number | null): string {
  return plan === "TEAM" && seats
    ? `Team (${seats} developers)`
    : PLAN_NAME[plan];
}

/** Razorpay Checkout for one month of a plan; falls back to email if billing is off. */
function useUpgrade(workspaceId: string) {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const [pending, setPending] = useState<PlanId | null>(null);

  async function upgrade(plan: PlanId, workspaceName: string, seats?: number) {
    setPending(plan);
    try {
      const order = await billingApi.createOrder(workspaceId, plan, seats);
      const what =
        plan === "TEAM" && seats
          ? `Team plan, ${seats} developers, 1 month (${formatInr(teamPriceInr(seats))})`
          : `${PLAN_NAME[plan]} plan, 1 month (${formatInr(PLANS.find((x) => x.id === plan)?.priceInr ?? 0)})`;
      const outcome = await openCheckout(order, {
        name: workspaceName,
        description: what,
        email: me?.email,
      });
      if (outcome.kind === "dismissed") {
        toast("Payment cancelled. You haven't been charged.");
        return;
      }
      if (outcome.kind === "failed") {
        toast.error(outcome.message);
        return;
      }
      const summary = await billingApi.verify(workspaceId, outcome.payment);
      queryClient.setQueryData(planKeys.detail(workspaceId), summary);
      toast.success(
        `You're on ${planWithSeats(summary.plan, summary.seats)}. Thank you!`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 503) {
        toast.error("Online payment is unavailable right now.", {
          description: "Try again in a few minutes, or email us to upgrade.",
          action: {
            label: "Email us",
            onClick: () => {
              window.location.href = upgradeMailto(plan, workspaceId);
            },
          },
        });
        return;
      }
      toast.error(errorMessage(error));
    } finally {
      setPending(null);
    }
  }
  return { upgrade, pending };
}

export function PlanCard({
  workspaceId,
  workspaceName,
  canManage,
}: {
  workspaceId: string;
  workspaceName: string;
  canManage: boolean;
}) {
  const { upgrade, pending } = useUpgrade(workspaceId);
  const query = useQuery({
    queryKey: planKeys.detail(workspaceId),
    queryFn: () => plansApi.get(workspaceId),
  });
  const p = query.data;
  const resets = p
    ? new Date(p.resetsAt).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
      })
    : "";
  // What to offer: Pro from Free/trial; Team (any size) from everything
  // else, including Team itself (to change the number of developers).
  const current = p && !p.trial ? p.plan : "FREE";
  const offers = useMemo<PlanId[]>(
    () => (current === "FREE" ? ["PRO", "TEAM"] : ["TEAM"]),
    [current],
  );
  const proPrice = PLANS.find((x) => x.id === "PRO")?.priceInr ?? 0;

  // Team seats: never fewer than the people (and invitations) already here.
  const people = p?.usage.developers ?? 1;
  const params = useSearchParams();
  const askedSeats = Number(params.get("seats"));
  const [seats, setSeats] = useState<number | null>(null);
  const teamSeats =
    seats ??
    clampSeats(
      askedSeats || (p?.plan === "TEAM" && !p.trial ? p.seats : null) || 5,
      people,
    );
  const sameTeam =
    current === "TEAM" && p?.seats != null && p.seats === teamSeats;

  // From the pricing page (?upgrade=PRO or ?upgrade=TEAM&seats=5): open
  // checkout once, then drop the params.
  const asked = params.get("upgrade") as PlanId | null;
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !p || !canManage || !asked) return;
    if (!offers.includes(asked)) return;
    started.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    void upgrade(
      asked,
      workspaceName,
      asked === "TEAM" ? teamSeats : undefined,
    );
  }, [p, canManage, asked, offers, upgrade, workspaceName, teamSeats]);

  return (
    <Card>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <CardTitle className="text-base">Plan &amp; usage</CardTitle>
          {p && (
            <Badge
              variant={
                p.trial ? "brand" : p.plan === "FREE" ? "outline" : "success"
              }
            >
              {p.trial ? "Team trial" : PLAN_NAME[p.plan]}
            </Badge>
          )}
        </div>
        <CardDescription>
          {p ? headline(p) : "What this workspace can use this month."}
        </CardDescription>
      </div>

      {query.isPending && (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      )}
      {query.isError && (
        <p className="text-sm text-destructive">{errorMessage(query.error)}</p>
      )}

      {p && (
        <>
          <div
            className={
              p.plan === "FREE"
                ? "grid grid-cols-1 gap-4 sm:grid-cols-3"
                : "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
            }
          >
            <Meter
              label="Briefs this month"
              used={p.usage.briefs}
              limit={p.limits.briefsPerMonth}
              hint={`Resets ${resets}`}
            />
            {p.plan !== "FREE" && (
              <Meter
                label="AI-checked answers"
                used={p.usage.aiChecks}
                limit={p.limits.aiChecksPerMonth}
                hint={`Resets ${resets}`}
              />
            )}
            <Meter
              label={
                p.limits.publicRepositories > 0
                  ? "Private repositories"
                  : "Repositories"
              }
              used={p.usage.repositories}
              limit={p.limits.repositories}
            />
            {p.limits.publicRepositories > 0 && (
              <Meter
                label="Public repositories"
                used={p.usage.publicRepositories}
                limit={p.limits.publicRepositories}
                hint="Free for open source, with the PR bot"
              />
            )}
            <Meter
              label="Developers"
              used={p.usage.developers}
              limit={p.limits.developers}
              neutral={p.limits.developers === 1}
              hint={
                p.limits.developers === 1
                  ? "Just you on this plan"
                  : "Includes pending invites"
              }
            />
          </div>
          <div className="flex items-center gap-2 text-sm">
            {p.limits.prBot || p.limits.prBotPublic ? (
              <Check className="size-4 text-brand" aria-hidden />
            ) : (
              <Minus className="size-4 text-muted-foreground" aria-hidden />
            )}
            <span>
              {p.limits.prBot
                ? "PR bot included"
                : p.limits.prBotPublic
                  ? "PR bot on public repositories; private ones need Pro or Team"
                  : "PR bot is part of Pro and Team"}
            </span>
          </div>
          {canManage && offers.includes("TEAM") && (
            <div className="flex flex-col gap-3 rounded-lg border border-white/[0.08] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">
                  Team · ₹699 per developer a month
                </span>
                <SeatPicker
                  seats={teamSeats}
                  onChange={setSeats}
                  atLeast={people}
                  disabled={pending !== null}
                />
              </div>
              <Button
                disabled={pending !== null}
                onClick={() => void upgrade("TEAM", workspaceName, teamSeats)}
              >
                {pending === "TEAM" && (
                  <Loader2 className="animate-spin" aria-hidden />
                )}
                {current === "TEAM"
                  ? sameTeam
                    ? "Renew Team for a month"
                    : `Change to ${teamSeats} developers`
                  : current === "FREE"
                    ? "Buy Team"
                    : "Switch to Team"}
              </Button>
            </div>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            {canManage && offers.includes("PRO") && (
              <Button
                variant="outline"
                disabled={pending !== null}
                onClick={() => void upgrade("PRO", workspaceName)}
              >
                {pending === "PRO" && (
                  <Loader2 className="animate-spin" aria-hidden />
                )}
                Buy Pro · {formatInr(proPrice)}/mo
              </Button>
            )}
            {canManage && current === "PRO" && p.paidUntil && (
              <Button
                variant="outline"
                disabled={pending !== null}
                onClick={() => void upgrade("PRO", workspaceName)}
              >
                {pending === "PRO" && (
                  <Loader2 className="animate-spin" aria-hidden />
                )}
                Renew Pro for a month
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href="/pricing">Compare plans</Link>
            </Button>
          </div>
          {canManage && current === "GROWTH" && (
            <p className="text-xs text-muted-foreground">
              Growth is no longer sold. It runs until your paid period ends;
              pick a Team size above to carry on.
            </p>
          )}
          {canManage && (
            <p className="text-xs text-muted-foreground">
              Paid securely with Razorpay (UPI, cards, netbanking). One payment
              = 30 days; renew any time and the days add up. Adding developers
              starts at once, and the days left are credited. No tax added at
              checkout.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
