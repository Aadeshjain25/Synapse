import type { Metadata } from "next";
import Link from "next/link";
import { FlaskConical, Map, MessageSquareText } from "lucide-react";

import { LandingBackdrop } from "@/components/landing/backdrop";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { Reveal } from "@/components/landing/reveal";
import { surface } from "@/components/landing/surface";
import { RecentRepos } from "@/components/public/recent-repos";
import { RepoSearch } from "@/components/public/repo-search";
import { POPULAR_REPOS } from "@/lib/public-repos";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Understand any GitHub repo in 60 seconds",
  description:
    "Paste a public GitHub repository and get its code map, ask where any change goes, and see dead code and duplicates. Free, no signup.",
  alternates: { canonical: "/github" },
};

const WHAT_YOU_GET = [
  {
    icon: Map,
    title: "Map",
    text: "The main areas, entry points, routes and the most used code, on one screen.",
  },
  {
    icon: MessageSquareText,
    title: "Ask",
    text: "“Where would I add rate limiting?” Files, lines, callers and tests, straight from the code graph.",
  },
  {
    icon: FlaskConical,
    title: "Cleanup",
    text: "Dead code, duplicate logic and calls inside loops, each with the exact line.",
  },
];

export default function GithubPage() {
  return (
    <>
      <SiteHeader />
      <main className="relative isolate">
        <LandingBackdrop />
        <div className="mx-auto flex max-w-5xl flex-col gap-16 px-6 pt-36 pb-24">
          <section className="flex flex-col items-center gap-6 text-center">
            <p className="animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] font-mono text-xs tracking-[0.2em] text-brand">
              FREE · NO SIGNUP
            </p>
            <h1
              style={{ animationDelay: "120ms" }}
              className="animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl"
            >
              Understand any GitHub repo in 60 seconds
            </h1>
            <p
              style={{ animationDelay: "240ms" }}
              className="animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] max-w-xl text-base text-muted-foreground text-pretty"
            >
              Paste a public repository. Synapse maps the code, shows where any
              change goes and what can be cleaned up.
            </p>
            <div
              style={{ animationDelay: "360ms" }}
              className="animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] w-full max-w-2xl"
            >
              <RepoSearch large autoFocus />
            </div>
            <p
              style={{ animationDelay: "480ms" }}
              className="animate-[fade-up_.8s_cubic-bezier(.2,.7,.2,1)_both] text-xs text-zinc-500"
            >
              Tip: swap <span className="font-mono">github.com</span> for{" "}
              <span className="font-mono">asksynapse.in/github</span> in any
              repo link.
            </p>
          </section>

          <Reveal>
            <section className="flex flex-col gap-4">
              <h2 className="text-sm font-medium text-muted-foreground">
                Try one
              </h2>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {POPULAR_REPOS.map((r) => (
                  <li key={r.fullName}>
                    <Link
                      href={`/github/${r.fullName}`}
                      className={cn(
                        surface,
                        "flex h-full flex-col gap-1 p-4 transition-all hover:-translate-y-0.5 hover:border-brand/40",
                      )}
                    >
                      <span className="truncate font-mono text-sm">
                        {r.fullName}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {r.blurb}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </Reveal>

          <RecentRepos />

          <Reveal>
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {WHAT_YOU_GET.map(({ icon: Icon, title, text }) => (
                <div
                  key={title}
                  className={cn(surface, "flex flex-col gap-2 p-6")}
                >
                  <Icon aria-hidden className="size-5 text-brand" />
                  <h3 className="font-medium">{title}</h3>
                  <p className="text-sm text-muted-foreground">{text}</p>
                </div>
              ))}
            </section>
          </Reveal>

          <Reveal>
            <section
              className={cn(
                surface,
                "flex flex-col items-center gap-4 p-8 text-center",
              )}
            >
              <h2 className="text-xl font-semibold">
                Your private repos, inside your AI agent
              </h2>
              <p className="max-w-xl text-sm text-muted-foreground">
                Connect GitHub and Claude Code, Claude or Cursor get this map
                before every task: fewer tokens, the right files first time.
              </p>
              <Link
                href="/signup"
                className="rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-brand-foreground"
              >
                Start free
              </Link>
            </section>
          </Reveal>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
