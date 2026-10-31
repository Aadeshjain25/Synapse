import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, CircleHelp, X } from "lucide-react";

import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { surface } from "@/components/landing/surface";
import {
  BENCH_DATE,
  BENCH_REPOS,
  benchTotals,
  TOKEN_RUNS,
  type BenchQuestion,
} from "@/lib/benchmarks";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Benchmarks",
  description:
    "How often Synapse finds the right code: 62 questions on Flask, Express, Fastify, Hono and more, checked by hand. Plus token savings for Claude Code.",
};

const t = benchTotals();

function Mark({ ok }: { ok: BenchQuestion["ai"] }) {
  if (ok === "unsure")
    return (
      <CircleHelp
        aria-label="not sure"
        className="mx-auto size-4 text-warning"
      />
    );
  return ok ? (
    <Check aria-label="right" className="mx-auto size-4 text-success" />
  ) : (
    <X aria-label="wrong" className="mx-auto size-4 text-destructive/80" />
  );
}

function Big({
  value,
  label,
  sub,
  lead,
}: {
  value: string;
  label: string;
  sub: string;
  lead?: boolean;
}) {
  return (
    <div
      className={cn(
        surface,
        "flex flex-col gap-2 p-6",
        lead && "border-brand/40",
      )}
    >
      <span
        className={cn(
          "font-display text-5xl font-semibold tracking-tight",
          lead &&
            "bg-gradient-to-r from-violet-200 to-cyan-200 bg-clip-text text-transparent",
        )}
      >
        {value}
      </span>
      <span className="font-medium">{label}</span>
      <span className="text-sm text-muted-foreground">{sub}</span>
    </div>
  );
}

export default function BenchmarksPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex max-w-5xl flex-col gap-16 px-6 py-20">
        <div className="flex max-w-3xl flex-col gap-4">
          <p className="font-mono text-[13px] text-brand">BENCHMARKS</p>
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            How often does Synapse find the right code?
          </h1>
          <p className="text-lg text-muted-foreground">
            We asked {t.questions} real questions about six codebases, including
            Flask, Express, Fastify and Hono, and checked every answer against
            the code by hand. Last run {BENCH_DATE}.
          </p>
        </div>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Big
            lead
            value={`${t.ai}%`}
            label="Right file, first try"
            sub="Code graph plus an AI check that reads the code"
          />
          <Big
            value={`${t.engine}%`}
            label="Code graph alone"
            sub="Right file first, no AI at all"
          />
          <Big
            value={`${t.top3}%`}
            label="Right file in the top 3"
            sub="What your AI agent gets to read first"
          />
          <Big
            value="0"
            label="False cleanup alarms"
            sub="Used code wrongly called unused"
          />
        </section>

        <section className="grid gap-8 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <h2 className="text-2xl font-semibold tracking-tight">
              How we test
            </h2>
            <ul className="flex flex-col gap-3 text-[15px] leading-relaxed text-muted-foreground">
              <li>
                <strong className="text-foreground">Real questions</strong>, the
                kind people ask on a first day in a codebase: “Where are
                sessions stored?”, “Where is CORS handled?”
              </li>
              <li>
                <strong className="text-foreground">
                  Answers found by hand.
                </strong>{" "}
                Before asking, we read the code to find the file that answers
                it. A question can have more than one right file.
              </li>
              <li>
                <strong className="text-foreground">Pinned versions.</strong>{" "}
                Every repository is scanned at one fixed commit or release, so
                answers can&apos;t drift.
              </li>
              <li>
                <strong className="text-foreground">
                  Run on every change.
                </strong>{" "}
                The test runs in our CI whenever the engine changes, and fails
                if accuracy drops.
              </li>
              <li>
                <strong className="text-foreground">
                  “Not sure” is a miss.
                </strong>{" "}
                When the AI says it can&apos;t tell, we count it as wrong, even
                though the page then shows the closest matches.
              </li>
            </ul>
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="text-2xl font-semibold tracking-tight">
              What the numbers don&apos;t say
            </h2>
            <ul className="flex flex-col gap-3 text-[15px] leading-relaxed text-muted-foreground">
              <li>
                {t.questions} questions is a start, not a final word. We add
                repositories and questions over time.
              </li>
              <li>
                Two of the six repositories are our own, and we wrote the
                questions. We also fixed engine misses this test found, so the
                code graph numbers are partly tuned to these repositories. The
                next round adds repositories the engine has never seen.
              </li>
              <li>
                Questions here ask for one place in the code. Broad questions
                (“how does auth work?”) get an overview instead and aren&apos;t
                scored.
              </li>
              <li>
                The code graph covers TypeScript, JavaScript and Python today.
              </li>
            </ul>
          </div>
        </section>

        <section className="flex flex-col gap-5">
          <h2 className="text-2xl font-semibold tracking-tight">
            Every question
          </h2>
          <div className="flex flex-col gap-3">
            {BENCH_REPOS.map((r) => {
              const ai = r.questions.filter((x) => x.ai === true).length;
              return (
                <details key={r.repo} className={cn(surface, "group p-0")}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4">
                    <span className="min-w-0 truncate font-mono text-sm">
                      {r.repo}
                      <span className="text-muted-foreground">
                        {" "}
                        @ {r.at}
                        {r.note ? ` · ${r.note}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {ai}/{r.questions.length} right first
                    </span>
                  </summary>
                  <div className="overflow-x-auto border-t border-white/[0.06] px-5 pb-4">
                    <table className="w-full min-w-[560px] text-sm">
                      <thead>
                        <tr className="text-xs text-muted-foreground">
                          <th className="py-3 text-left font-normal">
                            Question
                          </th>
                          <th className="w-28 py-3 font-normal">Code graph</th>
                          <th className="w-20 py-3 font-normal">Top 3</th>
                          <th className="w-24 py-3 font-normal">With AI</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.questions.map((x) => (
                          <tr
                            key={x.q}
                            className="border-t border-white/[0.05]"
                          >
                            <td className="py-2.5 pr-4">{x.q}</td>
                            <td>
                              <Mark ok={x.engine} />
                            </td>
                            <td>
                              <Mark ok={x.top3} />
                            </td>
                            <td>
                              <Mark ok={x.ai} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              );
            })}
          </div>
        </section>

        <section className="flex flex-col gap-5">
          <div className="flex max-w-3xl flex-col gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              Fewer tokens for your AI agent
            </h2>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Claude Code (Sonnet) did the same real tasks with and without a
              Synapse brief: 7 tasks per repository, 2 runs each, medians. Every
              edit compiled in both modes. Run on 20 October 2026.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {TOKEN_RUNS.map((r) => (
              <div
                key={r.repo}
                className={cn(surface, "flex flex-col gap-3 p-6")}
              >
                <div>
                  <p className="font-mono text-sm">{r.repo}</p>
                  <p className="text-xs text-muted-foreground">{r.note}</p>
                </div>
                <div className="flex items-end gap-6">
                  <div>
                    <p className="font-display text-4xl font-semibold">
                      {r.tokensPct}%
                    </p>
                    <p className="text-xs text-muted-foreground">
                      tokens · {r.tokens}
                    </p>
                  </div>
                  <div>
                    <p className="font-display text-4xl font-semibold">
                      {r.costPct}%
                    </p>
                    <p className="text-xs text-muted-foreground">
                      cost · {r.cost}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            A small sample: two repositories and tasks we wrote. Your savings
            depend on the repository and the task; planning tasks saved the most
            (up to 71% of the cost).
          </p>
        </section>

        <section
          className={cn(
            surface,
            "flex flex-col items-start gap-4 p-8 sm:flex-row sm:items-center sm:justify-between",
          )}
        >
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Try it on a repository you know
            </h2>
            <p className="text-sm text-muted-foreground">
              Any public GitHub repo, no sign-up. Tell us when it gets one
              wrong.
            </p>
          </div>
          <Link
            href="/github"
            className="inline-flex items-center gap-2 rounded-lg bg-foreground px-4 py-2.5 text-sm font-medium text-background"
          >
            Explore a repo <ArrowRight aria-hidden className="size-4" />
          </Link>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
