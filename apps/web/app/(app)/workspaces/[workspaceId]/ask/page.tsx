"use client";

import Link from "next/link";
import { ArrowRight, CornerDownLeft, Sparkles } from "lucide-react";

import { AnswerCard } from "@/components/answer/answer-card";
import { CodeReceipt } from "@/components/answer/code-receipt";
import { LogoMark } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/hooks/use-workspace";
import { DEMO_QUESTIONS } from "@/lib/demo";

const demo = DEMO_QUESTIONS[0]!;

export default function AskPage() {
  const { workspaceId } = useWorkspace();

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col items-center gap-5 pt-6 text-center">
        <div className="relative">
          <div
            aria-hidden
            className="absolute inset-0 -z-10 scale-150 rounded-full bg-brand/25 blur-2xl"
          />
          <LogoMark className="size-14" />
        </div>
        <Badge variant="brand">Coming soon</Badge>
        <h1 className="max-w-xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
          Ask your codebase anything.{" "}
          <span className="text-muted-foreground">
            Get answers with receipts.
          </span>
        </h1>
        <p className="max-w-lg text-sm text-muted-foreground">
          Ask Synapse is being built right now. Every answer will cite the exact
          files and lines it&apos;s based on — and say so when it can&apos;t
          find evidence.
        </p>
      </div>

      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <div
          aria-disabled
          className="flex items-center gap-3 rounded-2xl border border-input bg-card px-4 py-3 shadow-[0_0_0_4px_rgba(139,92,246,0.06)]"
        >
          <Sparkles className="size-[18px] shrink-0 text-brand" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {demo.q}
          </span>
          <span className="flex h-8 items-center gap-1.5 rounded-lg border bg-background px-2.5 text-xs text-muted-foreground">
            Ask <CornerDownLeft className="size-3" aria-hidden />
          </span>
        </div>

        <div className="relative">
          <span className="absolute -top-2.5 left-4 z-10 rounded-full border bg-background px-2 py-0.5 font-mono text-[10px] tracking-wide text-muted-foreground">
            PREVIEW
          </span>
          <AnswerCard answer={demo.a} meta={demo.meta} cites={demo.cites} />
        </div>
        <CodeReceipt />
      </div>

      <div className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border bg-card p-5">
          <p className="text-sm font-medium">What you&apos;ll be able to ask</p>
          <ul className="mt-3 flex flex-col gap-2 text-sm text-muted-foreground">
            {DEMO_QUESTIONS.map((q) => (
              <li key={q.q} className="flex gap-2">
                <span className="text-brand">›</span>
                {q.q}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col justify-between gap-4 rounded-xl border bg-card p-5">
          <div>
            <p className="text-sm font-medium">Get ready now</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Connect your repositories today. Synapse maps them in the
              background, so Ask works the day it ships.
            </p>
          </div>
          <Button asChild variant="outline" className="w-fit">
            <Link href={`/workspaces/${workspaceId}/repositories`}>
              Go to repositories
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
