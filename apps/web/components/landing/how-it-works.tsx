import { CitationChip } from "@/components/answer/answer-card";
import { CountUp } from "./count-up";
import { Reveal } from "./reveal";
import { SectionHeading } from "./section-heading";
import { SpotlightCard } from "./spotlight-card";
import { surface } from "./surface";

const card = `${surface} flex h-full flex-col gap-4 p-7`;

const STEPS = ["01", "02", "03"];

/** The number badge. Solid background so the track line passes *behind* it. */
function StepNumber({ n, className }: { n: string; className?: string }) {
  return (
    <span
      className={`relative z-10 flex size-10 items-center justify-center rounded-full border border-brand/50 bg-[#110d1c] font-mono text-[13px] text-brand shadow-[0_0_24px_-4px_rgba(139,92,246,0.7)] ${className ?? ""}`}
    >
      {n}
    </span>
  );
}

/**
 * Desktop: one row of step numbers above the cards, each centred over its
 * card, joined by a line with a light travelling along it. Centres of three
 * equal columns with a 16px gap sit at (100% - 32px) / 6 from each edge.
 */
function StepTrack() {
  return (
    <div aria-hidden className="relative mb-6 hidden md:block">
      <div className="absolute top-1/2 right-[calc((100%-32px)/6)] left-[calc((100%-32px)/6)] h-px -translate-y-1/2 bg-gradient-to-r from-brand/70 via-cyan-400/60 to-brand/70">
        <span className="absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 animate-[travel_3.6s_ease-in-out_infinite_alternate] rounded-full bg-white shadow-[0_0_12px_3px_rgba(139,92,246,0.9)]" />
      </div>
      <div className="grid grid-cols-3 gap-4">
        {STEPS.map((n) => (
          <div key={n} className="flex justify-center">
            <StepNumber n={n} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function HowItWorks() {
  return (
    <section
      id="how"
      aria-labelledby="how-h"
      className="mx-auto max-w-6xl px-6 pt-24 pb-10"
    >
      <SectionHeading
        id="how-h"
        eyebrow="HOW IT WORKS"
        title="From repository to cited context"
        accent="in three steps."
      />

      <div className="mt-14">
        <StepTrack />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Reveal delay={0}>
            <SpotlightCard className={card}>
              <StepNumber n="01" className="md:hidden" />
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Connect GitHub
              </h3>
              <p className="text-[15px] leading-relaxed text-muted-foreground">
                Install the Synapse GitHub App and choose exactly which
                repositories it can see. It never writes to your code.
              </p>
              <div className="mt-auto flex flex-col gap-2 font-mono text-[12.5px]">
                {["synapse-api", "synapse-web"].map((repo, i) => (
                  <div
                    key={repo}
                    className="flex justify-between rounded-lg border border-white/[0.06] bg-black/30 px-3 py-2.5"
                  >
                    <span>{repo}</span>
                    <span className="flex items-center gap-1.5 text-success">
                      <span
                        className="size-1.5 animate-pulse rounded-full bg-success"
                        style={{ animationDelay: `${i * 400}ms` }}
                      />
                      connected
                    </span>
                  </div>
                ))}
              </div>
            </SpotlightCard>
          </Reveal>

          <Reveal delay={120}>
            <SpotlightCard className={card}>
              <StepNumber n="02" className="md:hidden" />
              <h3 className="font-display text-xl font-semibold tracking-tight">
                We map the code
              </h3>
              <p className="text-[15px] leading-relaxed text-muted-foreground">
                Every module, route, function and data model becomes a node in a
                graph that refreshes on each push.
              </p>
              <div className="mt-auto grid grid-cols-3 gap-2 font-mono">
                {(
                  [
                    ["modules", 142],
                    ["routes", 61],
                    ["models", 18],
                  ] as const
                ).map(([label, n]) => (
                  <div
                    key={label}
                    className="rounded-lg border border-white/[0.06] bg-black/30 p-3"
                  >
                    <div className="text-[11px] text-zinc-500">{label}</div>
                    <div className="mt-1 text-lg">
                      <CountUp to={n} />
                    </div>
                  </div>
                ))}
              </div>
            </SpotlightCard>
          </Reveal>

          <Reveal delay={240}>
            <SpotlightCard className={card}>
              <StepNumber n="03" className="md:hidden" />
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Get the why, everywhere
              </h3>
              <p className="text-[15px] leading-relaxed text-muted-foreground">
                In every file, on every pull request, and inside Claude Code or
                Cursor. Every answer links to the files and lines behind it.
              </p>
              <div className="mt-auto">
                <CitationChip
                  glass
                  cite={{
                    n: 1,
                    dir: "auth/",
                    file: "auth.service.ts",
                    lines: "L128–139",
                  }}
                />
              </div>
            </SpotlightCard>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
