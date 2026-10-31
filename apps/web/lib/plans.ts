import { api } from "./api";
import { SITE } from "./site";

export type PlanId = "FREE" | "PRO" | "TEAM" | "GROWTH";

export interface PlanSummary {
  plan: PlanId;
  paidPlan: PlanId;
  trial: boolean;
  trialEndsAt: string | null;
  paidUntil: string | null;
  limits: {
    developers: number;
    repositories: number;
    briefsPerMonth: number;
    aiChecksPerMonth: number;
    prBot: boolean;
  };
  usage: {
    developers: number;
    repositories: number;
    briefs: number;
    aiChecks: number;
  };
  /** A cheaper plan already paid for, starting when this period ends. */
  scheduled: { plan: PlanId; startsAt: string | null } | null;
  resetsAt: string;
}

export interface PlanCard {
  id: PlanId;
  audience: "individual" | "team";
  name: string;
  /** Monthly price in rupees; 0 for free. */
  priceInr: number;
  usd: string;
  blurb: string;
  features: string[];
}

/** Same numbers as the API's PLAN_LIMITS. */
export const PLANS: PlanCard[] = [
  {
    id: "FREE",
    audience: "individual",
    name: "Free",
    priceInr: 0,
    usd: "",
    blurb: "Try Synapse on one repository.",
    features: [
      "1 developer",
      "1 repository",
      "50 briefs a month for your AI agent",
      "Ask why any line exists",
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
    priceInr: 2999,
    usd: "about $49",
    blurb: "For a team shipping with AI agents every day.",
    features: [
      "Up to 10 developers",
      "5 repositories",
      "2,000 briefs a month",
      "5,000 AI-checked answers a month",
      "PR bot: what a change affects, before review",
      "Full PR and decision history",
    ],
  },
  {
    id: "GROWTH",
    audience: "team",
    name: "Growth",
    priceInr: 8999,
    usd: "about $149",
    blurb: "For bigger teams and more repositories.",
    features: [
      "Up to 30 developers",
      "20 repositories",
      "10,000 briefs a month",
      "15,000 AI-checked answers a month",
      "Everything in Team",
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
export function upgradeMailto(plan: PlanId, workspaceId?: string): string {
  const subject = `Upgrade to Synapse ${PLAN_NAME[plan]}`;
  const body = workspaceId
    ? `Hi, I'd like to move workspace ${workspaceId} to the ${PLAN_NAME[plan]} plan.`
    : `Hi, I'd like to use Synapse ${PLAN_NAME[plan]} for my team.`;
  return `mailto:${SITE.contactEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const planKeys = {
  detail: (workspaceId: string) => ["plan", workspaceId] as const,
};

export const plansApi = {
  get: (workspaceId: string) =>
    api.get<PlanSummary>(`/workspaces/${encodeURIComponent(workspaceId)}/plan`),
};
