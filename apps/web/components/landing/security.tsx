import { Activity, Eye, LayoutGrid, ShieldCheck } from "lucide-react";

import { Reveal } from "./reveal";
import { SectionHeading } from "./section-heading";

const ITEMS = [
  {
    icon: Eye,
    title: "Read-only on your code",
    body: "The GitHub App reads contents and metadata. Its only write is one comment per pull request, which you can turn off. It can never push, merge or change settings.",
  },
  {
    icon: ShieldCheck,
    title: "Never used for training",
    body: "Your code is not used to train models, and never passes through free-tier AI APIs.",
  },
  {
    icon: LayoutGrid,
    title: "Isolated per workspace",
    body: "Every query is scoped to one workspace. Outsiders get a 404 — not even a hint a resource exists.",
  },
  {
    icon: Activity,
    title: "Verified events",
    body: "Every GitHub webhook is HMAC-verified and processed exactly once.",
  },
];

export function Security() {
  return (
    <section
      id="security"
      aria-labelledby="security-h"
      className="mx-auto max-w-6xl px-6 pt-24 pb-10"
    >
      <SectionHeading
        id="security-h"
        eyebrow="SECURITY"
        title="Built for code you can't afford"
        accent="to leak."
      />
      <div className="mt-14 grid grid-cols-1 gap-x-4 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
        {ITEMS.map(({ icon: Icon, title, body }, i) => (
          <Reveal
            key={title}
            delay={i * 90}
            className="group rounded-2xl border border-white/[0.06] bg-white/[0.02] p-6 backdrop-blur-sm transition-colors duration-300 hover:border-brand/40"
          >
            <span className="flex size-11 items-center justify-center rounded-xl border border-white/[0.08] bg-gradient-to-b from-white/[0.08] to-transparent">
              <Icon
                className="size-5 text-zinc-200 transition-colors group-hover:text-brand"
                style={{
                  animation: `float-y 4s ease-in-out ${i * 0.5}s infinite`,
                }}
                aria-hidden
              />
            </span>
            <h3 className="mt-5 font-display text-[17px] font-semibold">
              {title}
            </h3>
            <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted-foreground">
              {body}
            </p>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
