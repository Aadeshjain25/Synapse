"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Copy,
  CornerDownLeft,
  Sparkles,
} from "lucide-react";

import { AnswerCard } from "@/components/answer/answer-card";
import { Button } from "@/components/ui/button";
import { DEMO_QUESTIONS } from "@/lib/demo";
import { SITE } from "@/lib/site";
import { cn } from "@/lib/utils";
import type { NeuralGraph } from "./neural-graph";

type Phase = "typing" | "tracing" | "answer" | "reset";

const ROUTES = DEMO_QUESTIONS.map((q) => q.clusters);

/** Headline words; `accent` words use the serif italic gradient. */
const HEADLINE: { text: string; muted?: boolean; accent?: boolean }[][] = [
  [
    { text: "Every line knows" },
    { text: "why", accent: true },
    { text: "it exists." },
  ],
  [
    { text: "No blame. Just", muted: true },
    { text: "context.", accent: true },
  ],
];

const MCP_COMMAND = `claude mcp add --transport http synapse-public ${SITE.url}/api/v1/public/mcp`;

/** Shared "glass" surface for the floating hero UI. */
const glass =
  "border border-white/10 bg-white/[0.045] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_30px_80px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl backdrop-saturate-150";

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Headline words rise in one after another on load. */
function AnimatedHeadline() {
  let index = 0;
  return (
    <h1 className="font-display text-[46px] leading-[1.0] font-semibold tracking-[-0.045em] sm:text-[64px] lg:text-[66px]">
      {HEADLINE.map((line, li) => (
        <span key={li} className="block">
          {line.flatMap((part) =>
            part.text.split(" ").map((word) => {
              const delay = 120 + index++ * 70;
              return (
                <span
                  key={`${word}-${delay}`}
                  className={cn(
                    "inline-block animate-[word-in_.8s_cubic-bezier(.2,.7,.2,1)_both]",
                    part.muted && "text-zinc-500",
                  )}
                  style={{ animationDelay: `${delay}ms` }}
                >
                  {part.accent ? (
                    <span className="accent-serif text-[1.08em] tracking-normal">
                      {word}
                    </span>
                  ) : (
                    word
                  )}
                  &nbsp;
                </span>
              );
            }),
          )}
        </span>
      ))}
    </h1>
  );
}

/** One-command setup: the public MCP server, copyable. */
function McpCommand() {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard
      ?.writeText(MCP_COMMAND)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => undefined);
  };
  return (
    <div
      className={cn(
        "flex max-w-[560px] items-center gap-2 rounded-xl py-1.5 pr-1.5 pl-3.5",
        glass,
      )}
    >
      <span aria-hidden className="font-mono text-sm text-brand">
        $
      </span>
      <code className="min-w-0 flex-1 truncate font-mono text-[13px] text-zinc-200">
        {MCP_COMMAND}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy command"}
        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
      >
        {copied ? (
          <Check className="size-4 text-success" aria-hidden />
        ) : (
          <Copy className="size-4" aria-hidden />
        )}
      </button>
    </div>
  );
}

export function Hero() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const graphRef = useRef<NeuralGraph | null>(null);
  const [ready, setReady] = useState(false);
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
            calm: prefersReducedMotion(),
          });
          setReady(true);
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
      later(typeNext, 1200);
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
      className="relative overflow-hidden border-b border-zinc-900 lg:min-h-[calc(100vh-4rem)]"
    >
      <div
        aria-hidden
        className="absolute inset-0 hidden bg-[radial-gradient(ellipse_50%_60%_at_72%_45%,rgba(139,92,246,0.16),transparent_70%)] lg:block"
      />
      <div
        aria-hidden
        className={cn(
          "absolute inset-x-0 top-0 h-[420px] transition-opacity duration-[1500ms] lg:inset-0 lg:h-auto",
          ready ? "opacity-80" : "opacity-0",
        )}
      >
        <canvas ref={canvasRef} className="absolute inset-0 block size-full" />
      </div>
      {/* Legibility: darken behind the copy, fade into the page below. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 hidden bg-[radial-gradient(ellipse_55%_70%_at_15%_50%,rgba(9,9,11,0.9)_0%,rgba(9,9,11,0.5)_45%,transparent_75%)] lg:block"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-[300px] h-[120px] bg-gradient-to-b from-transparent to-background lg:hidden"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-background"
      />

      <div className="relative z-10 mx-auto max-w-6xl px-6 pt-[360px] pb-10 sm:pt-[400px] lg:flex lg:min-h-[calc(100vh-4rem)] lg:items-center lg:pt-0 lg:pb-24">
        <div className="max-w-[720px]">
          <Link
            href="#try"
            className={cn(
              "mb-7 inline-flex max-w-full animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] items-center gap-2 rounded-full px-3 py-1.5 text-[13px] text-zinc-300 transition-colors hover:text-white",
              glass,
            )}
          >
            <span aria-hidden className="relative flex size-2 shrink-0">
              <span className="absolute inset-0 animate-ping rounded-full bg-success/70" />
              <span className="relative size-2 rounded-full bg-success" />
            </span>
            <span className="truncate">
              <span className="font-medium text-white">Live now</span>
              {" · "}any public repo in Claude Code
              <span className="hidden sm:inline">, no signup</span>
            </span>
            <ArrowRight className="size-3.5 shrink-0" aria-hidden />
          </Link>
          <AnimatedHeadline />

          <p
            className="mt-6 max-w-[520px] animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] text-lg leading-relaxed text-muted-foreground"
            style={{ animationDelay: "750ms" }}
          >
            Codebase memory for AI coding agents. Synapse tells Claude Code and
            Cursor exactly which files, callers and tests matter before they
            code, and catches what they broke after, on every PR.
          </p>

          <Link
            href="/benchmarks"
            className="mt-5 inline-flex w-fit animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] items-baseline gap-2 text-sm text-zinc-300 hover:text-white"
            style={{ animationDelay: "800ms" }}
          >
            <span className="font-semibold text-white">−58% tokens</span>
            <span className="text-zinc-600">·</span>
            <span className="font-semibold text-white">−48% cost</span>
            <span className="text-zinc-400 underline-offset-4 hover:underline">
              for Claude Code on a repo we never tuned on
            </span>
          </Link>

          <div
            className={cn(
              "mt-9 flex max-w-[560px] animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] items-center gap-3 rounded-2xl py-2 pr-2 pl-4",
              glass,
            )}
            style={{ animationDelay: "900ms" }}
          >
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
            <span className="flex h-10 shrink-0 items-center gap-2 rounded-[10px] border border-white/10 bg-white/[0.06] px-3.5 text-sm font-medium text-zinc-200">
              Ask
              <CornerDownLeft className="size-3 text-zinc-500" aria-hidden />
            </span>
          </div>

          <div
            className="mt-3.5 flex animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] items-center gap-2"
            style={{ animationDelay: "1000ms" }}
          >
            {DEMO_QUESTIONS.map((item, i) => (
              <span
                key={item.q}
                className={cn(
                  "h-[3px] rounded-full transition-all duration-500",
                  i === q ? "w-7 bg-brand" : "w-[18px] bg-zinc-700",
                )}
              />
            ))}
            <span className="ml-1.5 font-mono text-xs text-zinc-500">
              example {q + 1} / {DEMO_QUESTIONS.length}
            </span>
          </div>

          <div
            className="mt-9 flex animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-3 sm:flex-row sm:items-center"
            style={{ animationDelay: "1100ms" }}
          >
            <Button
              asChild
              size="lg"
              className="group h-12 px-5 font-semibold shadow-[0_0_40px_-8px_rgba(139,92,246,0.6)]"
            >
              <Link href="/signup">
                Start free
                <ArrowRight
                  aria-hidden
                  className="transition-transform group-hover:translate-x-0.5"
                />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className={cn("h-12 px-5 hover:bg-white/[0.08]", glass)}
            >
              <Link href="#how">See how it works</Link>
            </Button>
          </div>
          <Link
            href="/github"
            className="mt-4 inline-flex w-fit animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] items-center gap-1.5 text-sm text-zinc-300 underline-offset-4 hover:text-white hover:underline"
            style={{ animationDelay: "1150ms" }}
          >
            Or try it on any public GitHub repo, no signup
            <ArrowRight aria-hidden className="size-3.5" />
          </Link>
          <div
            id="try"
            className="mt-6 flex animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] scroll-mt-24 flex-col gap-2"
            style={{ animationDelay: "1180ms" }}
          >
            <p className="text-[13px] text-zinc-400">
              Or plug any public repo into Claude Code in one command:
            </p>
            <McpCommand />
          </div>
          <p
            className="mt-5 animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] text-[13px] text-zinc-500"
            style={{ animationDelay: "1200ms" }}
          >
            Works with GitHub · Claude Code · Cursor · Your code never trains
            models
          </p>
        </div>
      </div>

      <div className="relative z-20 mx-auto max-w-6xl px-6 pb-16 lg:absolute lg:right-[max(0px,calc((100%-72rem)/2))] lg:bottom-[9vh] lg:w-[488px] lg:p-0 lg:pr-6">
        <div className="min-h-[340px] lg:min-h-0" aria-live="polite">
          {phase === "tracing" && (
            <div
              className={cn(
                "flex animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both] items-center gap-3 rounded-2xl px-4 py-3.5 text-sm text-zinc-200",
                glass,
              )}
            >
              <span className="relative flex size-2.5 shrink-0">
                <span className="absolute inset-0 animate-ping rounded-full bg-brand" />
                <span className="relative size-2.5 rounded-full bg-brand" />
              </span>
              Tracing the code graph
              <span className="ml-auto font-mono text-xs text-zinc-400">
                {demo.route}
              </span>
            </div>
          )}
          {phase === "answer" && (
            <AnswerCard
              key={q}
              glass
              answer={demo.a}
              meta={demo.meta}
              cites={demo.cites}
              className="animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both]"
            />
          )}
        </div>
      </div>
    </section>
  );
}
