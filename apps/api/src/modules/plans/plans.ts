import { Plan } from '@prisma/client';

export interface PlanLimits {
  /** Members, including pending invitations. */
  developers: number;
  repositories: number;
  /** plan_change calls per calendar month (UTC). */
  briefsPerMonth: number;
  /** AI-checked answers per calendar month on the paid AI key. */
  aiChecksPerMonth: number;
  prBot: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  [Plan.FREE]: {
    developers: 1,
    repositories: 1,
    briefsPerMonth: 50,
    aiChecksPerMonth: 50,
    prBot: false,
  },
  [Plan.PRO]: {
    developers: 1,
    repositories: 3,
    briefsPerMonth: 1000,
    aiChecksPerMonth: 1000,
    prBot: true,
  },
  [Plan.TEAM]: {
    developers: 10,
    repositories: 5,
    briefsPerMonth: 2000,
    aiChecksPerMonth: 5000,
    prBot: true,
  },
  [Plan.GROWTH]: {
    developers: 30,
    repositories: 20,
    briefsPerMonth: 10000,
    aiChecksPerMonth: 15000,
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

/** AI-checked answers in the free trial: enough to judge them, not a free Team. */
export const TRIAL_AI_CHECKS = 300;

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
  workspace: {
    plan: Plan;
    trialEndsAt: Date | null;
    paidUntil?: Date | null;
    nextPlan?: Plan | null;
    nextPaidUntil?: Date | null;
  },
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
  // A cheaper plan paid for during the last one takes over when it ends.
  if (
    workspace.nextPlan &&
    workspace.nextPlan !== Plan.FREE &&
    workspace.nextPaidUntil &&
    workspace.nextPaidUntil > now
  ) {
    return {
      plan: workspace.nextPlan,
      trial: false,
      limits: PLAN_LIMITS[workspace.nextPlan],
    };
  }
  if (workspace.trialEndsAt && workspace.trialEndsAt > now) {
    return {
      plan: Plan.TEAM,
      trial: true,
      limits: { ...PLAN_LIMITS[Plan.TEAM], aiChecksPerMonth: TRIAL_AI_CHECKS },
    };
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

/**
 * What a payment does to a workspace's plan:
 * - the same plan: adds 30 days after the time left;
 * - a dearer plan: starts now, and the time left on the old plan is turned
 *   into days of the new one at the two prices (nothing paid is lost);
 * - a cheaper plan while a dearer one runs: starts when the current period
 *   ends (the current plan keeps going until then).
 */
export function applyPayment(
  ws: {
    plan: Plan;
    paidUntil: Date | null;
    nextPlan?: Plan | null;
    nextPaidUntil?: Date | null;
  },
  bought: Plan,
  now: Date,
): {
  plan: Plan;
  paidUntil: Date;
  nextPlan: Plan | null;
  nextPaidUntil: Date | null;
} {
  const period = PAID_PERIOD_DAYS * DAY_MS;
  const running =
    ws.plan !== Plan.FREE && !!ws.paidUntil && ws.paidUntil > now
      ? ws.paidUntil
      : null;
  if (!running) {
    // Nothing running: a scheduled cheaper plan (if any) is what's live.
    const queued =
      ws.nextPlan && ws.nextPaidUntil && ws.nextPaidUntil > now
        ? { plan: ws.nextPlan, until: ws.nextPaidUntil }
        : null;
    if (queued && queued.plan === bought)
      return {
        plan: bought,
        paidUntil: new Date(queued.until.getTime() + period),
        nextPlan: null,
        nextPaidUntil: null,
      };
    if (queued)
      return applyPayment(
        { plan: queued.plan, paidUntil: queued.until },
        bought,
        now,
      );
    return {
      plan: bought,
      paidUntil: new Date(now.getTime() + period),
      nextPlan: null,
      nextPaidUntil: null,
    };
  }
  if (ws.plan === bought) {
    return {
      plan: bought,
      paidUntil: new Date(running.getTime() + period),
      nextPlan: ws.nextPlan ?? null,
      nextPaidUntil: ws.nextPaidUntil ?? null,
    };
  }
  if (PLAN_PRICE_PAISE[bought] > PLAN_PRICE_PAISE[ws.plan]) {
    const left = running.getTime() - now.getTime();
    // A cheaper plan already paid for and waiting its turn is credited too;
    // otherwise upgrading would throw that money away.
    const queuedLeft =
      ws.nextPlan && ws.nextPaidUntil && ws.nextPaidUntil > running
        ? ws.nextPaidUntil.getTime() - running.getTime()
        : 0;
    const credit =
      (left * PLAN_PRICE_PAISE[ws.plan] +
        (ws.nextPlan ? queuedLeft * PLAN_PRICE_PAISE[ws.nextPlan] : 0)) /
      PLAN_PRICE_PAISE[bought];
    return {
      plan: bought,
      paidUntil: new Date(now.getTime() + period + Math.floor(credit)),
      nextPlan: null,
      nextPaidUntil: null,
    };
  }
  // Cheaper: queue it after the current period (stacking on one already queued).
  const after =
    ws.nextPlan === bought && ws.nextPaidUntil && ws.nextPaidUntil > running
      ? ws.nextPaidUntil
      : running;
  return {
    plan: ws.plan,
    paidUntil: running,
    nextPlan: bought,
    nextPaidUntil: new Date(after.getTime() + period),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
