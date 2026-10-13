"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CornerDownLeft, Sparkles } from "lucide-react";

import { AnswerCard } from "@/components/answer/answer-card";
import { Button } from "@/components/ui/button";
import { DEMO_QUESTIONS } from "@/lib/demo";
import { cn } from "@/lib/utils";
import type { NeuralGraph } from "./neural-graph";

type Phase = "typing" | "tracing" | "answer" | "reset";

const ROUTES = DEMO_QUESTIONS.map((q) => q.clusters);

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function Hero() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const graphRef = useRef<NeuralGraph | null>(null);
  const [q, setQ] = useState(0);
  const [phase, setPhase] = useState<Phase>("typing");
  const [typed, setTyped] = useState("");

  // Three.js scene: loaded after first paint, in its own chunk.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    import("./neural-graph")
      .then(({ createNeuralGraph }) => {
        if (cancelled) return;
        try {
          graphRef.current = createNeuralGraph(canvas, {
            routes: ROUTES,
            still: prefersReducedMotion(),
          });
          if (prefersReducedMotion()) graphRef.current.trace(0, true);
        } catch {
          graphRef.current = null; // No WebGL: the gradient backdrop stays.
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      graphRef.current?.dispose();
      graphRef.current = null;
    };
  }, []);

  // The ask → trace → answer loop.
  useEffect(() => {
    if (prefersReducedMotion()) {
      setTyped(DEMO_QUESTIONS[0]!.q);
      setPhase("answer");
      return;
    }

    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const later = (fn: () => void, ms: number) => {
      timer = setTimeout(() => alive && fn(), ms);
    };

    const run = (index: number) => {
      const text = DEMO_QUESTIONS[index]!.q;
      setQ(index);
      setPhase("typing");
      setTyped("");
      let i = 0;
      const typeNext = () => {
        i += 1;
        setTyped(text.slice(0, i));
        if (i < text.length) later(typeNext, 28 + Math.random() * 42);
        else
          later(() => {
            setPhase("tracing");
            graphRef.current?.trace(index);
            later(() => {
              setPhase("answer");
              later(() => {
                setPhase("reset");
                graphRef.current?.clear();
                later(() => run((index + 1) % DEMO_QUESTIONS.length), 900);
              }, 6500);
            }, 1800);
          }, 450);
      };
      later(typeNext, 700);
    };
    run(0);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  const demo = DEMO_QUESTIONS[q]!;

  return (
    <section
      id="top"
      aria-label="Ask Synapse demo"
      className="relative overflow-hidden border-b border-zinc-900 lg:min-h-[800px]"
    >
      <div
        aria-hidden
        className="absolute inset-0 bg-[radial-gradient(ellipse_50%_60%_at_72%_45%,rgba(139,92,246,0.16),transparent_70%),radial-gradient(ellipse_30%_40%_at_85%_70%,rgba(34,211,238,0.08),transparent_70%)]"
      />
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 h-[400px] lg:inset-0 lg:h-auto"
      >
        <canvas ref={canvasRef} className="absolute inset-0 block size-full" />
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_18%_45%,rgba(9,9,11,0.92)_0%,rgba(9,9,11,0.55)_45%,transparent_75%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-background"
      />

      <div className="relative z-10 mx-auto max-w-6xl px-6 pt-[330px] pb-10 sm:pt-[380px] lg:pt-28 lg:pb-0">
        <div className="max-w-[640px]">
          <div className="inline-flex items-center gap-2.5 rounded-full border bg-card/70 py-1.5 pr-3 pl-2.5 text-[13px] text-zinc-300 backdrop-blur">
            <span className="relative flex size-2">
              <span className="absolute inset-0 animate-ping rounded-full bg-brand" />
              <span className="relative size-2 rounded-full bg-brand" />
            </span>
            Private beta · design partners wanted
          </div>

          <h1 className="mt-7 text-[44px] leading-[1.02] font-semibold tracking-[-0.035em] text-balance sm:text-6xl lg:text-[58px]">
            Ask your codebase anything.{" "}
            <span className="text-zinc-500">Get answers with receipts.</span>
          </h1>

          <p className="mt-6 max-w-[520px] text-lg leading-relaxed text-muted-foreground">
            Synapse maps your repositories into a living graph and answers
            engineering questions with the exact files and lines as evidence.
          </p>

          <div className="mt-9 flex max-w-[560px] items-center gap-3 rounded-[14px] border border-input bg-card/90 py-2 pr-2 pl-4 shadow-[0_0_0_4px_rgba(139,92,246,0.06),0_20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur">
            <Sparkles className="size-[18px] shrink-0 text-brand" aria-hidden />
            <div
              role="status"
              aria-label="Example question"
              className="h-6 min-w-0 flex-1 truncate text-[15px] leading-6 sm:text-base"
            >
              {typed}
              {(phase === "typing" || phase === "reset") && (
                <span className="ml-0.5 inline-block h-[18px] w-0.5 animate-[caret_1s_steps(1)_infinite] bg-brand align-[-3px]" />
              )}
            </div>
            <span className="flex h-10 shrink-0 items-center gap-2 rounded-[9px] border border-input bg-secondary px-3.5 text-sm font-medium text-zinc-200">
              Ask
              <CornerDownLeft className="size-3 text-zinc-500" aria-hidden />
            </span>
          </div>

          <div className="mt-3.5 flex items-center gap-2">
            {DEMO_QUESTIONS.map((item, i) => (
              <span
                key={item.q}
                className={cn(
                  "h-[3px] w-[18px] rounded-full transition-colors",
                  i === q ? "bg-brand" : "bg-zinc-700",
                )}
              />
            ))}
            <span className="ml-1.5 font-mono text-xs text-zinc-500">
              example {q + 1} / {DEMO_QUESTIONS.length}
            </span>
          </div>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button asChild size="lg" className="h-12 px-5 font-semibold">
              <Link href="#access">
                Request early access
                <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="h-12 bg-background/60 px-5"
            >
              <Link href="#how">See how it works</Link>
            </Button>
          </div>
          <p className="mt-5 text-[13px] text-zinc-500">
            Read-only GitHub App · Your code never trains models
          </p>
        </div>
      </div>

      <div className="relative z-20 mx-auto max-w-6xl px-6 pb-16 lg:absolute lg:right-[max(0px,calc((100%-72rem)/2))] lg:bottom-[72px] lg:w-[488px] lg:p-0 lg:pr-6">
        <div className="min-h-[340px] lg:min-h-0" aria-live="polite">
          {phase === "tracing" && (
            <div className="flex animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both] items-center gap-3 rounded-[14px] border bg-card/90 px-4 py-3.5 text-sm text-zinc-300 backdrop-blur">
              <span className="relative flex size-2.5 shrink-0">
                <span className="absolute inset-0 animate-ping rounded-full bg-brand" />
                <span className="relative size-2.5 rounded-full bg-brand" />
              </span>
              Tracing the code graph
              <span className="ml-auto font-mono text-xs text-zinc-500">
                {demo.route}
              </span>
            </div>
          )}
          {phase === "answer" && (
            <AnswerCard
              key={q}
              answer={demo.a}
              meta={demo.meta}
              cites={demo.cites}
              className="animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both]"
            />
          )}
        </div>
      </div>
    </section>
  );
}
