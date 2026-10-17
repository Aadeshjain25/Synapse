import { CodeReceipt } from "@/components/answer/code-receipt";
import { Reveal } from "./reveal";
import { SectionHeading } from "./section-heading";
import { SpotlightCard } from "./spotlight-card";
import { surface } from "./surface";

const card = `${surface} flex min-w-0 flex-col gap-3.5 p-7`;

/** "LIVE" is green with a pulse: it means the feature ships today. */
function Tag({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-[11px] text-success">
      <span aria-hidden className="relative flex size-1.5">
        <span className="absolute inset-0 animate-ping rounded-full bg-success/70" />
        <span className="relative size-1.5 rounded-full bg-success" />
      </span>
      {children}
    </span>
  );
}

const CALLERS = [
  ["auth.controller.ts", "L42"],
  ["session.guard.ts", "L18"],
  ["invitations.service.ts", "L77"],
] as const;

const AGENT_TOOLS = ["plan_change", "why", "blast_radius", "find_existing"];

export function Features() {
  return (
    <section
      id="product"
      aria-labelledby="product-h"
      className="mx-auto max-w-6xl px-6 pt-24 pb-10"
    >
      <SectionHeading
        id="product-h"
        eyebrow="PRODUCT"
        title="Context your team usually keeps"
        accent="in its head."
      />
      <div className="mt-14 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Reveal delay={0} className="md:col-span-2">
          <SpotlightCard className={`${card} h-full`}>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-[22px] font-semibold tracking-tight">
                Every line knows why
              </h3>
              <Tag>LIVE</Tag>
            </div>
            <p className="max-w-[520px] text-[15px] leading-relaxed text-muted-foreground">
              Decisions from pull requests, reviews and reverts, linked to the
              exact lines they explain. Every answer cites a file and a line
              range; when there&apos;s no evidence, Synapse says so instead of
              guessing.
            </p>
            <CodeReceipt className="mt-2.5" animated />
          </SpotlightCard>
        </Reveal>

        <Reveal delay={90}>
          <SpotlightCard className={`${card} h-full`}>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Know what breaks
              </h3>
              <Tag>LIVE</Tag>
            </div>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Every caller of a file or function, straight from the code graph.
              Rebuilt on every push, never hand-drawn, never stale.
            </p>
            <div className="mt-auto flex flex-col gap-1.5 font-mono text-[12px]">
              <div className="text-[11px] text-zinc-500">
                token.service.ts · hashToken() · 3 callers
              </div>
              {CALLERS.map(([file, line]) => (
                <div
                  key={file}
                  className="flex justify-between rounded-lg border border-white/[0.06] bg-black/30 px-3 py-2"
                >
                  <span className="truncate">{file}</span>
                  <span className="text-zinc-500">{line}</span>
                </div>
              ))}
            </div>
          </SpotlightCard>
        </Reveal>

        <Reveal delay={180}>
          <SpotlightCard className={`${card} h-full`}>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Guardrails for AI agents
              </h3>
              <Tag>LIVE</Tag>
            </div>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Connect Claude Code or Cursor over MCP in one command. Before your
              agent writes code, it gets the exact files and lines to touch,
              functions to reuse, and past decisions not to break.
            </p>
            <div className="mt-auto flex flex-wrap gap-1.5">
              {AGENT_TOOLS.map((tool) => (
                <span
                  key={tool}
                  className="rounded-md border border-white/[0.06] bg-black/30 px-2 py-1 font-mono text-[11.5px] text-brand"
                >
                  {tool}
                </span>
              ))}
            </div>
          </SpotlightCard>
        </Reveal>

        <Reveal delay={270}>
          <SpotlightCard className={`${card} h-full`}>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Every PR, checked
              </h3>
              <Tag>LIVE</Tag>
            </div>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              One comment on every pull request: risk, blast radius, duplicate
              and dead code, API calls in loops, and the past decisions it
              touches. Ship small, ship safe.
            </p>
          </SpotlightCard>
        </Reveal>

        <Reveal delay={360}>
          <SpotlightCard className={`${card} h-full`}>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Knowledge that never leaves
              </h3>
            </div>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              When someone moves on, their reasoning stays. New engineers get
              each file&apos;s story on day one. No blame, just context.
            </p>
          </SpotlightCard>
        </Reveal>
      </div>
    </section>
  );
}
