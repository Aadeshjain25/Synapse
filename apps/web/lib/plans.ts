import { api } from "./api";
import { SITE } from "./site";

export type PlanId = "FREE" | "PRO" | "TEAM" | "GROWTH";

export interface PlanSummary {
  plan: PlanId;
  /** Paid Team seats; null on other plans, the old flat Team and the trial. */
  seats: number | null;
  paidPlan: PlanId;
  trial: boolean;
  trialEndsAt: string | null;
  paidUntil: string | null;
  limits: {
    developers: number;
    /** Where publicRepositories > 0 (Free): private repositories only. */
    repositories: number;
    /** Public repositories allowed on their own (Free); 0: they count as repositories. */
    publicRepositories: number;
    briefsPerMonth: number;
    aiChecksPerMonth: number;
    /** PR bot on every repository. */
    prBot: boolean;
    /** PR bot on public repositories. */
    prBotPublic: boolean;
  };
  usage: {
    developers: number;
    repositories: number;
    publicRepositories: number;
    briefs: number;
    aiChecks: number;
  };
  /** A cheaper plan already paid for, starting when this period ends. */
  scheduled: {
    plan: PlanId;
    seats: number | null;
    startsAt: string | null;
  } | null;
  resetsAt: string;
}

export type PlanCardId = "FREE" | "PRO" | "TEAM" | "ENTERPRISE";

export interface PlanCard {
  id: PlanCardId;
  audience: "individual" | "team";
  name: string;
  /** Monthly price in rupees (per developer when `perSeat`); 0 for free; null: custom. */
  priceInr: number | null;
  perSeat?: boolean;
  usd: string;
  blurb: string;
  features: string[];
}

/** Team: ₹699 per developer a month, 3 to 50 developers. Same as the API. */
export const TEAM_SEAT_INR = 699;
export const TEAM_MIN_SEATS = 3;
export const TEAM_MAX_SEATS = 50;

/** Seats to offer: at least the minimum and everyone already in the workspace. */
export function clampSeats(n: number, atLeast = TEAM_MIN_SEATS): number {
  const low = Math.min(TEAM_MAX_SEATS, Math.max(TEAM_MIN_SEATS, atLeast));
  if (!Number.isFinite(n)) return low;
  return Math.min(TEAM_MAX_SEATS, Math.max(low, Math.round(n)));
}

export function teamPriceInr(seats: number): number {
  return seats * TEAM_SEAT_INR;
}

/** Same numbers as the API's PLAN_LIMITS and teamLimits. */
export const PLANS: PlanCard[] = [
  {
    id: "FREE",
    audience: "individual",
    name: "Free",
    priceInr: 0,
    usd: "",
    blurb: "Try Synapse, and free for open source.",
    features: [
      "1 developer",
      "1 private repository",
      "2 public repositories, with the PR bot",
      "50 briefs a month for your AI agent",
      "Claude, Claude Code and Cursor",
    ],
  },
  {
    id: "PRO",
    audience: "individual",
    name: "Pro",
    priceInr: 799,
    usd: "about $9",
    blurb: "For one developer who codes with AI every day.",
    features: [
      "Just you",
      "3 repositories",
      "1,000 briefs a month",
      "1,000 AI-checked answers a month",
      "PR bot on your repositories",
      "Full PR and decision history",
    ],
  },
  {
    id: "TEAM",
    audience: "team",
    name: "Team",
    priceInr: TEAM_SEAT_INR,
    perSeat: true,
    usd: "about $8",
    blurb: "For a team shipping with AI agents every day.",
    features: [
      "3 to 50 developers",
      "1 repository per developer (at least 5)",
      "300 briefs per developer a month (at least 2,000)",
      "500 AI-checked answers per developer a month (at least 5,000)",
      "PR bot: what a change breaks, before review",
      "Full PR and decision history",
    ],
  },
  {
    id: "ENTERPRISE",
    audience: "team",
    name: "Enterprise",
    priceInr: null,
    usd: "",
    blurb: "For bigger teams and stricter setups.",
    features: [
      "More than 50 developers",
      "Everything in Team",
      "Pay by invoice",
      "Self-hosting: ask us",
      "Priority support",
    ],
  },
];

export const PLAN_NAME: Record<PlanId, string> = {
  FREE: "Free",
  PRO: "Pro",
  TEAM: "Team",
  GROWTH: "Growth",
};

export function formatInr(n: number): string {
  return `₹${n.toLocaleString("en-IN")}`;
}

/** Whole days left until `iso` (never negative). */
export function daysLeft(iso: string, now = new Date()): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now.getTime()) / 86_400_000));
}

/** Upgrades are by email until online payment is live. */
export function upgradeMailto(
  plan: PlanId | "ENTERPRISE",
  workspaceId?: string,
): string {
  const name = plan === "ENTERPRISE" ? "Enterprise" : PLAN_NAME[plan];
  const subject = `Upgrade to Synapse ${name}`;
  const body = workspaceId
    ? `Hi, I'd like to move workspace ${workspaceId} to the ${name} plan.`
    : `Hi, I'd like to use Synapse ${name} for my team.`;
  return `mailto:${SITE.contactEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const planKeys = {
  detail: (workspaceId: string) => ["plan", workspaceId] as const,
};

export const plansApi = {
  get: (workspaceId: string) =>
    api.get<PlanSummary>(`/workspaces/${encodeURIComponent(workspaceId)}/plan`),
};
