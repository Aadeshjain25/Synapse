import { CitationChip } from "@/components/answer/answer-card";
import { Reveal } from "./reveal";
import { SectionHeading } from "./section-heading";
import { SpotlightCard } from "./spotlight-card";

const card =
  "flex flex-col gap-4 rounded-2xl border bg-[#0f0f11] p-7 transition-colors hover:border-zinc-700";

export function HowItWorks() {
  return (
    <section
      id="how"
      aria-labelledby="how-h"
      className="mx-auto max-w-6xl px-6 pt-28 pb-10"
    >
      <SectionHeading
        id="how-h"
        eyebrow="HOW IT WORKS"
        title="From repository to cited answer in three steps."
      />
      <div className="mt-14 grid gap-4 md:grid-cols-3">
        <Reveal delay={0}>
          <SpotlightCard className={`${card} h-full`}>
            <span className="font-mono text-[13px] text-zinc-500">01</span>
            <h3 className="text-xl font-semibold tracking-tight">
              Connect GitHub
            </h3>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Install the read-only Synapse GitHub App and choose exactly which
              repositories it can see.
            </p>
            <div className="mt-auto flex flex-col gap-2 font-mono text-[12.5px]">
              {["synapse-api", "synapse-web"].map((repo) => (
                <div
                  key={repo}
                  className="flex justify-between rounded-lg border border-zinc-800/70 bg-background px-3 py-2.5"
                >
                  <span>{repo}</span>
                  <span className="text-success">● connected</span>
                </div>
              ))}
            </div>
          </SpotlightCard>
        </Reveal>
        <Reveal delay={90}>
          <SpotlightCard className={`${card} h-full`}>
            <span className="font-mono text-[13px] text-zinc-500">02</span>
            <h3 className="text-xl font-semibold tracking-tight">
              We map the code
            </h3>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Every module, route, function and data model becomes a node in a
              graph that refreshes on each push.
            </p>
            <div className="mt-auto grid grid-cols-3 gap-2 font-mono">
              {[
                ["modules", "142"],
                ["routes", "61"],
                ["models", "18"],
              ].map(([label, n]) => (
                <div
                  key={label}
                  className="rounded-lg border border-zinc-800/70 bg-background p-3"
                >
                  <div className="text-[11px] text-zinc-500">{label}</div>
                  <div className="mt-1 text-base">{n}</div>
                </div>
              ))}
            </div>
          </SpotlightCard>
        </Reveal>
        <Reveal delay={180}>
          <SpotlightCard className={`${card} h-full`}>
            <span className="font-mono text-[13px] text-zinc-500">03</span>
            <h3 className="text-xl font-semibold tracking-tight">
              Ask, get evidence
            </h3>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Ask in plain English. Every answer links to the files and line
              ranges it is built on.
            </p>
            <div className="mt-auto">
              <CitationChip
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
    </section>
  );
}
