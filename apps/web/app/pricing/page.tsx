import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";

import { LandingBackdrop } from "@/components/landing/backdrop";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { PlanCta } from "@/components/landing/plan-cta";
import { surface } from "@/components/landing/surface";
import { TeamSeats } from "@/components/landing/team-seats";
import { Button } from "@/components/ui/button";
import { formatInr, PLANS, upgradeMailto, type PlanCard } from "@/lib/plans";
import { SITE } from "@/lib/site";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Free for one developer and for open source. Team is ₹699 per developer a month. Every new workspace starts with a 14-day Team trial.",
};

const FAQ = [
  {
    q: "What's a brief?",
    a: "One plan_change call: when your AI agent (Claude Code, Claude, Cursor) starts a task, Synapse tells it which files and lines to touch, the pattern to follow, the decisions not to break and the tests to run. Other Synapse tools, like why, don't count.",
  },
  {
    q: "What happens when the briefs run out?",
    a: "Nothing breaks. Your agent is told the month's briefs are used up and carries on the usual way, searching the repository itself. Briefs reset on the 1st of every month.",
  },
  {
    q: "What are AI-checked answers?",
    a: "When you ask Synapse a question, an AI model reads the matching code and points to the exact lines. On paid plans this runs on our paid AI account, which doesn't use your code to train models. When the month's checks run out, you still get Synapse's own answer. Your AI agent's briefs never use it.",
  },
  {
    q: "How does Team pricing work?",
    a: "₹699 per developer a month, from 3 developers up to 50. You pay for the seats you pick, and invitations stop when they're full. Adding developers mid-month starts the bigger team at once, and the days left are credited at your old price. Over 50 developers? Talk to us about Enterprise.",
  },
  {
    q: "Is it free for open source?",
    a: "Yes. A Free workspace can connect 2 public repositories, and the PR bot comments on their pull requests at no cost, alongside 1 private repository.",
  },
  {
    q: "Can I change plans?",
    a: "Any time. Moving up (or adding developers) starts at once, and the days left on your old plan count towards the new one. Moving down starts when your current 30 days end, so you keep what you paid for.",
  },
  {
    q: "How does the trial work?",
    a: "Every new workspace gets Team for 14 days, no card needed. When it ends, the workspace moves to Free and keeps its data. Upgrade any time to Pro or Team.",
  },
  {
    q: "How do I pay?",
    a: "Monthly, in rupees: the price you see is what you pay. Pay in Settings with UPI, cards or netbanking through Razorpay; one payment covers 30 days, renewals add up, and nothing is charged automatically. Prefer an invoice? Email us. Outside India, founding teams pay $99 a month by invoice, by bank transfer in USD, GBP or EUR.",
  },
  {
    q: "Is my code used to train AI?",
    a: "Never. The GitHub App is read-only apart from the optional PR comment, every workspace is isolated, and you can delete everything at any time.",
  },
];

function Tier({ plan }: { plan: PlanCard }) {
  const featured = plan.id === "TEAM";
  const cta =
    plan.id === "FREE"
      ? { label: "Start free", href: "/signup" }
      : plan.id === "PRO"
        ? { label: "Get Pro", href: "/signup" }
        : plan.id === "TEAM"
          ? { label: "Start 14-day trial", href: "/signup" }
          : { label: "Talk to us", href: upgradeMailto("ENTERPRISE") };
  return (
    <div
      className={cn(
        surface,
        "flex flex-col gap-6 p-7",
        featured &&
          "border-brand/50 bg-brand/[0.06] shadow-[0_0_60px_-20px_rgba(139,92,246,0.55)] hover:border-brand/70",
      )}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xl font-semibold tracking-tight">
            {plan.name}
          </h3>
          {featured && (
            <span className="rounded-full border border-brand/40 bg-brand/15 px-2.5 py-0.5 font-mono text-[11px] tracking-wide text-brand">
              MOST TEAMS
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{plan.blurb}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="font-display text-4xl font-semibold tracking-tight">
            {plan.priceInr === null
              ? "Custom"
              : plan.priceInr === 0
                ? "₹0"
                : formatInr(plan.priceInr)}
          </span>
          {plan.priceInr !== null && (
            <span className="text-sm text-muted-foreground">
              {plan.priceInr === 0
                ? "forever"
                : plan.perSeat
                  ? "/ developer"
                  : "/ month"}
            </span>
          )}
        </div>
        <span className="text-xs text-muted-foreground">
          {plan.priceInr === null
            ? "For more than 50 developers"
            : plan.priceInr === 0
              ? "No card needed"
              : plan.perSeat
                ? `per month · ${plan.usd}`
                : plan.usd.replace(/^about/, "About")}
        </span>
      </div>
      <ul className="flex flex-1 flex-col gap-2.5 text-sm">
        {plan.features.map((f) => (
          <li key={f} className="flex gap-2.5">
            <Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      {plan.perSeat ? (
        <TeamSeats label={cta.label} href={cta.href} featured={featured} />
      ) : (
        <PlanCta
          plan={plan.id}
          label={cta.label}
          href={cta.href}
          featured={featured}
        />
      )}
    </div>
  );
}

export default function PricingPage() {
  return (
    <>
      <SiteHeader />
      <main className="relative isolate">
        <LandingBackdrop />
        <section className="mx-auto flex max-w-6xl flex-col gap-14 px-6 pt-20 pb-24">
          <div className="flex flex-col items-center gap-4 text-center">
            <p className="font-mono text-[12.5px] tracking-[0.14em] text-brand">
              PRICING
            </p>
            <h1 className="max-w-3xl font-display text-[40px] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-[56px]">
              Pay for the team,{" "}
              <span className="accent-serif">not the tokens.</span>
            </h1>
            <p className="max-w-xl text-[15px] text-muted-foreground">
              Start free. Every new workspace gets the Team plan for 14 days, no
              card needed. In our{" "}
              <Link href="/benchmarks" className="underline underline-offset-4">
                benchmarks
              </Link>
              , agents with a Synapse brief used about a third fewer tokens. Pro
              for yourself, Team for your team, Free for open source.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-6">
            {(
              [
                [
                  "individual",
                  "For individuals",
                  "Your own repos, your own AI agent.",
                ],
                [
                  "team",
                  "For teams",
                  "Shared memory for everyone on the codebase.",
                ],
              ] as const
            ).map(([audience, title, sub]) => (
              <div key={audience} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-xl font-semibold tracking-tight">
                    {title}
                  </h2>
                  <p className="text-sm text-muted-foreground">{sub}</p>
                </div>
                <div className="grid flex-1 grid-cols-1 gap-5 sm:grid-cols-2">
                  {PLANS.filter((p) => p.audience === audience).map((p) => (
                    <Tier key={p.id} plan={p} />
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div
            className={cn(
              surface,
              "flex flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:items-center",
            )}
          >
            <div className="flex flex-col gap-1">
              <h2 className="font-semibold">
                Founding teams: $99 a month, flat, for up to 10 developers
              </h2>
              <p className="text-sm text-muted-foreground">
                A free 14-day pilot on one of your repositories, set up with
                the founder, then $99 a month for the whole team, locked for a
                year. Pay by bank transfer in USD, GBP or EUR, or in rupees.
                A few places left.
              </p>
            </div>
            <Button asChild variant="outline" className="shrink-0">
              <a
                href={`mailto:${SITE.contactEmail}?subject=${encodeURIComponent("Synapse founding team")}`}
              >
                Start a founding pilot
              </a>
            </Button>
          </div>

          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
            <h2 className="font-display text-2xl font-semibold tracking-tight">
              Questions
            </h2>
            <dl className="flex flex-col divide-y divide-white/[0.06] border-y border-white/[0.06]">
              {FAQ.map(({ q, a }) => (
                <div key={q} className="flex flex-col gap-2 py-5">
                  <dt className="font-medium">{q}</dt>
                  <dd className="text-[15px] leading-relaxed text-muted-foreground">
                    {a}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-muted-foreground">
              Prices are in Indian rupees, no tax added at checkout. See our{" "}
              <Link
                href="/terms"
                className="text-foreground underline underline-offset-4"
              >
                Terms
              </Link>{" "}
              for billing details.
            </p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
