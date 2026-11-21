import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Reveal } from "./reveal";

export function EarlyAccess() {
  return (
    <section
      id="access"
      aria-labelledby="access-h"
      className="mx-auto max-w-6xl px-6 pt-24 pb-28"
    >
      <Reveal className="beam-border relative overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.025] px-6 py-16 backdrop-blur-sm sm:px-12">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(ellipse_50%_80%_at_50%_0%,rgba(139,92,246,0.22),transparent_70%),radial-gradient(ellipse_40%_60%_at_50%_120%,rgba(34,211,238,0.12),transparent_70%)]"
        />
        <div className="relative flex flex-col items-center gap-[18px] text-center">
          <h2
            id="access-h"
            className="font-display text-[36px] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-[56px]"
          >
            Ship with context,{" "}
            <span className="accent-serif">not guesswork.</span>
          </h2>
          <p className="max-w-[560px] text-[17px] leading-relaxed text-muted-foreground">
            Free to start. Connect a repo, plug Synapse into Claude Code or
            Cursor, and your agent knows what to touch before it codes.
          </p>
          <div className="mt-3.5 flex flex-col items-center gap-3 sm:flex-row">
            <Button
              asChild
              size="lg"
              className="group h-12 px-6 font-semibold shadow-[0_0_40px_-8px_rgba(139,92,246,0.6)]"
            >
              <Link href="/signup">
                Start free
                <ArrowRight
                  aria-hidden
                  className="transition-transform group-hover:translate-x-0.5"
                />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-12 px-6">
              <Link href="/github">Try any public repo, no signup</Link>
            </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
