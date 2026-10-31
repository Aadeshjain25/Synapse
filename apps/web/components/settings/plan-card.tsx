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
  daysLeft,
  formatInr,
  PLAN_NAME,
  PLANS,
  type PlanId,
  planKeys,
  plansApi,
  upgradeMailto,
  type PlanSummary,
} from "@/lib/plans";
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
      ? ` ${PLAN_NAME[p.scheduled.plan]} starts after that.`
      : "";
    return `You're on ${PLAN_NAME[p.plan]}, paid until ${until}.${next}`;
  }
  if (p.plan === "FREE")
    return "1 developer, 1 repository and 50 briefs a month. Go Pro for yourself, or Team for your team.";
  return `You're on ${PLAN_NAME[p.plan]}. Thanks for supporting Synapse.`;
}

/** Razorpay Checkout for one month of a plan; falls back to email if billing is off. */
function useUpgrade(workspaceId: string) {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const [pending, setPending] = useState<PlanId | null>(null);

  async function upgrade(plan: PlanId, workspaceName: string) {
    setPending(plan);
    try {
      const order = await billingApi.createOrder(workspaceId, plan);
      const price = PLANS.find((x) => x.id === plan)?.priceInr ?? 0;
      const outcome = await openCheckout(order, {
        name: workspaceName,
        description: `${PLAN_NAME[plan]} plan, 1 month (${formatInr(price)})`,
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
      toast.success(`You're on ${PLAN_NAME[summary.plan]}. Thank you!`);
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
  // What to offer next: Pro or Team from Free/trial; Team from Pro; Growth from Team.
  const current = p && !p.trial ? p.plan : "FREE";
  const offers = useMemo<PlanId[]>(
    () =>
      current === "FREE"
        ? ["PRO", "TEAM"]
        : current === "PRO"
          ? ["TEAM"]
          : current === "TEAM"
            ? ["GROWTH"]
            : [],
    [current],
  );
  const priceOf = (id: PlanId) => PLANS.find((x) => x.id === id)?.priceInr ?? 0;

  // From the pricing page (?upgrade=PRO): open checkout once, then drop the param.
  const params = useSearchParams();
  const asked = params.get("upgrade") as PlanId | null;
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !p || !canManage || !asked) return;
    if (!offers.includes(asked)) return;
    started.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    void upgrade(asked, workspaceName);
  }, [p, canManage, asked, offers, upgrade, workspaceName]);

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
              label="Repositories"
              used={p.usage.repositories}
              limit={p.limits.repositories}
            />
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
            {p.limits.prBot ? (
              <Check className="size-4 text-brand" aria-hidden />
            ) : (
              <Minus className="size-4 text-muted-foreground" aria-hidden />
            )}
            <span className={cn(!p.limits.prBot && "text-muted-foreground")}>
              PR bot {p.limits.prBot ? "included" : "is part of Pro and Team"}
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            {canManage &&
              offers.map((id, k) => (
                <Button
                  key={id}
                  variant={k === 0 ? "default" : "outline"}
                  disabled={pending !== null}
                  onClick={() => void upgrade(id, workspaceName)}
                >
                  {pending === id && (
                    <Loader2 className="animate-spin" aria-hidden />
                  )}
                  {current === "FREE" ? "Buy" : "Upgrade to"} {PLAN_NAME[id]} ·{" "}
                  {formatInr(priceOf(id))}/mo
                </Button>
              ))}
            {canManage && !p.trial && p.plan !== "FREE" && p.paidUntil && (
              <Button
                variant="outline"
                disabled={pending !== null}
                onClick={() => void upgrade(p.plan, workspaceName)}
              >
                {pending === p.plan && (
                  <Loader2 className="animate-spin" aria-hidden />
                )}
                Renew {PLAN_NAME[p.plan]} for a month
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href="/pricing">Compare plans</Link>
            </Button>
          </div>
          {canManage && (
            <p className="text-xs text-muted-foreground">
              Paid securely with Razorpay (UPI, cards, netbanking). One payment
              = 30 days; renew any time and the days add up. No tax added at
              checkout.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
