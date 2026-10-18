import { Plan } from '@prisma/client';

export interface PlanLimits {
  /** Members, including pending invitations. */
  developers: number;
  repositories: number;
  /** plan_change calls per calendar month (UTC). */
  briefsPerMonth: number;
  prBot: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  [Plan.FREE]: {
    developers: 1,
    repositories: 1,
    briefsPerMonth: 50,
    prBot: false,
  },
  [Plan.PRO]: {
    developers: 1,
    repositories: 3,
    briefsPerMonth: 1000,
    prBot: true,
  },
  [Plan.TEAM]: {
    developers: 10,
    repositories: 5,
    briefsPerMonth: 2000,
    prBot: true,
  },
  [Plan.GROWTH]: {
    developers: 30,
    repositories: 20,
    briefsPerMonth: 10000,
    prBot: true,
  },
};

export const PLAN_LABEL: Record<Plan, string> = {
  [Plan.FREE]: 'Free',
  [Plan.PRO]: 'Pro',
  [Plan.TEAM]: 'Team',
  [Plan.GROWTH]: 'Growth',
};

/** Monthly price in paise (₹799 / ₹2,999 / ₹8,999). Charged by Razorpay. */
export const PLAN_PRICE_PAISE: Record<Plan, number> = {
  [Plan.FREE]: 0,
  [Plan.PRO]: 79900,
  [Plan.TEAM]: 299900,
  [Plan.GROWTH]: 899900,
};

/** One payment buys this many days of a plan. */
export const PAID_PERIOD_DAYS = 30;

export const UPGRADE_HINT = 'Upgrade at asksynapse.in/pricing.';

/** What a workspace is entitled to right now. */
export interface EffectivePlan {
  plan: Plan;
  /** The TEAM trial is running (the workspace has not paid yet). */
  trial: boolean;
  limits: PlanLimits;
}

/**
 * A paid plan counts until `paidUntil` (no date = set by hand, no end).
 * Otherwise a workspace whose trial hasn't ended gets TEAM limits.
 */
export function effectivePlan(
  workspace: { plan: Plan; trialEndsAt: Date | null; paidUntil?: Date | null },
  now: Date,
): EffectivePlan {
  const paid =
    workspace.plan !== Plan.FREE &&
    (!workspace.paidUntil || workspace.paidUntil > now);
  if (paid) {
    return {
      plan: workspace.plan,
      trial: false,
      limits: PLAN_LIMITS[workspace.plan],
    };
  }
  if (workspace.trialEndsAt && workspace.trialEndsAt > now) {
    return { plan: Plan.TEAM, trial: true, limits: PLAN_LIMITS[Plan.TEAM] };
  }
  return { plan: Plan.FREE, trial: false, limits: PLAN_LIMITS[Plan.FREE] };
}

/** Usage month key in UTC, e.g. "2026-10". */
export function monthKey(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** First moment of the next UTC month: when monthly usage resets. */
export function nextReset(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
