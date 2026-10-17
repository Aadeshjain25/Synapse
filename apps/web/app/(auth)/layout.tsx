import Link from "next/link";
import type { ReactNode } from "react";
import {
  GitPullRequest,
  Lightbulb,
  Radar,
  Sparkles,
  Users,
} from "lucide-react";

import { AppBackdrop } from "@/components/app/app-backdrop";
import { Logo } from "@/components/brand/logo";

const POINTS = [
  {
    icon: Lightbulb,
    title: "The why behind every line",
    body: "Reasons pulled from PRs, reviews and reverts, linked to the exact code.",
  },
  {
    icon: Radar,
    title: "What breaks before you change it",
    body: "Every file and call site that depends on the code you're touching.",
  },
  {
    icon: Sparkles,
    title: "Cleanup AI agents leave behind",
    body: "Dead code, duplicate functions and calls inside loops.",
  },
];

/** Illustrative code for the preview card (not a real repository). */
const CODE: { n: number; text: ReactNode; hot?: boolean }[] = [
  {
    n: 128,
    hot: true,
    text: (
      <>
        <span className="text-violet-300">if</span> (session.revokedAt) {"{"}
      </>
    ),
  },
  {
    n: 129,
    hot: true,
    text: (
      <>
        {"  "}
        <span className="text-violet-300">const</span> recent = now - revokedAt{" "}
        {"<"} <span className="text-sky-300/90">GRACE_MS</span>;
      </>
    ),
  },
  {
    n: 130,
    hot: true,
    text: (
      <>
        {"  "}
        <span className="text-violet-300">if</span> (!recent){" "}
        <span className="text-violet-300">await</span> revokeFamily(id);
      </>
    ),
  },
  { n: 131, text: "}" },
];

function StoryPreview() {
  return (
    <div className="relative w-full max-w-lg">
      <div
        aria-hidden
        className="absolute -inset-6 rounded-[28px] bg-[radial-gradient(ellipse_at_center,rgba(139,92,246,0.22),transparent_70%)] blur-2xl"
      />
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/80 shadow-2xl shadow-black/40 backdrop-blur">
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3 font-mono text-xs">
          <span className="text-muted-foreground">src/auth/</span>
          <span className="font-semibold">session.service.ts</span>
          <span className="ml-auto flex gap-3 font-sans text-[11px] text-muted-foreground">
            <span>
              <span className="text-foreground">4</span> files depend on it
            </span>
            <span>
              <span className="text-foreground">6</span> PRs
            </span>
          </span>
        </div>

        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-2 text-xs font-medium">
            <Lightbulb className="size-3.5 text-brand" aria-hidden />
            Why this code exists
          </div>
          <div className="flex items-start gap-2">
            <p className="flex-1 text-[14px] leading-snug font-medium">
              Keep a short grace window before treating token reuse as theft
            </p>
            <span className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] text-success">
              Confirmed
            </span>
          </div>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Two tabs refreshing at once both send the old token. Without a grace
            window, real users get signed out.
          </p>

          <div className="overflow-hidden rounded-lg border border-white/10 bg-black/60 font-mono text-[11.5px]">
            <div className="flex items-center border-b border-white/10 px-3 py-1.5 text-[10.5px] text-muted-foreground">
              session.service.ts · L128–130
              <span className="ml-auto">changed in PR #15</span>
            </div>
            <div className="py-1">
              {CODE.map((line) => (
                <div
                  key={line.n}
                  className="relative flex leading-[19px] whitespace-pre"
                >
                  {line.hot && (
                    <span
                      aria-hidden
                      className="absolute inset-0 bg-brand/[0.13] shadow-[inset_2px_0_0_var(--brand)]"
                    />
                  )}
                  <span className="relative w-10 shrink-0 pr-3 text-right text-zinc-600">
                    {line.n}
                  </span>
                  <span className="relative text-zinc-300">{line.text}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5">
              <GitPullRequest className="size-3" aria-hidden />
              From a review comment on PR #15
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5">
              <Users className="size-3" aria-hidden />2 people know this code
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <AppBackdrop />
      <div className="flex flex-col px-6 py-8 sm:px-10">
        <Link href="/" className="w-fit">
          <Logo />
        </Link>
        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          {children}
        </main>
        <p className="text-xs text-muted-foreground">
          Read-only GitHub access · Your code is never used for training
        </p>
      </div>

      <aside className="relative hidden overflow-hidden border-l border-white/[0.06] bg-white/[0.015] lg:flex lg:flex-col lg:items-center lg:justify-center lg:px-12 lg:py-16">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_50%_35%,rgba(139,92,246,0.16),transparent_70%),radial-gradient(ellipse_50%_40%_at_80%_90%,rgba(34,211,238,0.08),transparent_70%)]"
        />
        <div className="relative flex w-full max-w-lg flex-col gap-10">
          <div className="flex flex-col gap-3">
            <span className="w-fit rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] text-muted-foreground">
              Team memory for codebases
            </span>
            <h2 className="font-display text-4xl leading-[1.05] font-semibold tracking-[-0.035em] xl:text-[44px]">
              Every line knows <span className="accent-serif">why</span> it
              exists.
            </h2>
            <p className="text-sm text-muted-foreground">
              No blame, just context, for the people and the AI agents changing
              your code.
            </p>
          </div>

          <StoryPreview />

          <ul className="flex flex-col gap-4">
            {POINTS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04]">
                  <Icon className="size-4 text-brand" aria-hidden />
                </span>
                <span className="flex flex-col">
                  <span className="text-sm font-medium">{title}</span>
                  <span className="text-[13px] text-muted-foreground">
                    {body}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
