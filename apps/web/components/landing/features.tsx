import { CodeReceipt } from "@/components/answer/code-receipt";
import { Reveal } from "./reveal";
import { SectionHeading } from "./section-heading";
import { SpotlightCard } from "./spotlight-card";
import { surface } from "./surface";

const card = `${surface} flex min-w-0 flex-col gap-3.5 p-7`;

function Tag({ children }: { children: string }) {
  return (
    <span className="rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 font-mono text-[11px] text-brand">
      {children}
    </span>
  );
}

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
              <Tag>BUILDING</Tag>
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
                Living repo map
              </h3>
              <Tag>BUILDING</Tag>
            </div>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              See how services, modules and data models connect — generated from
              code, never hand-drawn, never stale.
            </p>
            <svg
              viewBox="0 0 280 150"
              role="img"
              aria-label="Small graph of connected modules"
              className="mt-auto h-auto w-full"
            >
              <g stroke="#3f3f46" strokeWidth="1.2" fill="none">
                <path d="M40 40 L120 70 L200 35 M120 70 L150 120 L240 110 M40 40 L60 115 L150 120 M200 35 L240 110" />
              </g>
              <circle cx="40" cy="40" r="7" fill="#8b5cf6" />
              <circle cx="120" cy="70" r="9" fill="#fafafa">
                <animate
                  attributeName="r"
                  values="9;11;9"
                  dur="2.4s"
                  repeatCount="indefinite"
                />
              </circle>
              <circle cx="200" cy="35" r="6" fill="#22d3ee" />
              <circle cx="150" cy="120" r="7" fill="#34d399" />
              <circle cx="60" cy="115" r="5" fill="#a78bfa" />
              <circle cx="240" cy="110" r="6" fill="#22d3ee" />
            </svg>
          </SpotlightCard>
        </Reveal>

        <Reveal delay={180}>
          <SpotlightCard className={`${card} h-full`}>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Guardrails for AI agents
              </h3>
              <Tag>NEXT</Tag>
            </div>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Before Cursor or Claude writes code: the exact files and lines to
              touch, functions to reuse, and past decisions not to break.
            </p>
          </SpotlightCard>
        </Reveal>

        <Reveal delay={270}>
          <SpotlightCard className={`${card} h-full`}>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Every PR, checked
              </h3>
              <Tag>NEXT</Tag>
            </div>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Blast radius, risk, duplicate and dead code, and what broke in
              these files before. Ship small, ship safe.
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
