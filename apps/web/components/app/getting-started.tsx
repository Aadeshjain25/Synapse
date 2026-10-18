"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Check, Circle, X } from "lucide-react";

import { Card } from "@/components/ui/card";
import { onboardingApi, onboardingSteps } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

const dismissKey = (workspaceId: string) =>
  `synapse.gettingStarted.dismissed.${workspaceId}`;

/**
 * "Get started": the path from connecting GitHub to Synapse in the team's AI
 * agents, with live progress. Hides itself when everything is done or the
 * user dismisses it.
 */
export function GettingStarted({ workspaceId }: { workspaceId: string }) {
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(dismissKey(workspaceId)) === "1");
    } catch {
      setDismissed(false);
    }
  }, [workspaceId]);

  const status = useQuery({
    queryKey: ["workspaces", workspaceId, "onboarding"],
    queryFn: () => onboardingApi.status(workspaceId),
    refetchInterval: (q) => {
      const s = q.state.data;
      // Poll while a scan or the first history sync is still running.
      return s && s.repositories > 0 && (!s.scanned || !s.historySynced)
        ? 10_000
        : false;
    },
  });

  if (dismissed || !status.data) return null;
  const steps = onboardingSteps(status.data, workspaceId);
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(dismissKey(workspaceId), "1");
    } catch {
      // Storage blocked: hidden until the next visit.
    }
  }

  return (
    <Card className="mb-6 gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Get started</h2>
          <p className="text-xs text-muted-foreground">
            {done} of {steps.length} done · about 5 minutes to the first PR
            review in your repo
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Hide getting started"
          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-brand transition-all"
          style={{ width: `${(done / steps.length) * 100}%` }}
        />
      </div>
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {steps.map((step) => (
          <li
            key={step.id}
            className={cn(
              "flex flex-col gap-1.5 rounded-lg border p-3 text-xs",
              step.done ? "border-success/30 bg-success/5" : "bg-background/40",
            )}
          >
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              {step.done ? (
                <Check className="size-3.5 text-success" aria-hidden />
              ) : (
                <Circle
                  className="size-3.5 text-muted-foreground"
                  aria-hidden
                />
              )}
              {step.title}
            </span>
            <span className="text-muted-foreground">{step.detail}</span>
            {step.href && step.action && (
              <Link
                href={step.href}
                target={step.external ? "_blank" : undefined}
                rel={step.external ? "noreferrer" : undefined}
                className="mt-auto inline-flex items-center gap-1 font-medium text-brand hover:underline"
              >
                {step.action}
                <ArrowUpRight className="size-3" aria-hidden />
              </Link>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
