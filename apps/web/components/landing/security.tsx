import { Activity, Eye, LayoutGrid, ShieldCheck } from "lucide-react";

import { Reveal } from "./reveal";
import { SectionHeading } from "./section-heading";

const ITEMS = [
  {
    icon: Eye,
    title: "Read-only by design",
    body: "The GitHub App reads contents and metadata. It can never push, merge or change settings.",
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
        title="Built for code you can't afford to leak."
      />
      <div className="mt-14 grid gap-x-4 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
        {ITEMS.map(({ icon: Icon, title, body }, i) => (
          <Reveal
            key={title}
            delay={i * 90}
            className="group border-t border-input pt-5 transition-colors hover:border-brand/60"
          >
            <Icon
              className="size-[22px] text-zinc-200 transition-colors group-hover:text-brand"
              aria-hidden
            />
            <h3 className="mt-4 text-[17px] font-semibold">{title}</h3>
            <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted-foreground">
              {body}
            </p>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
