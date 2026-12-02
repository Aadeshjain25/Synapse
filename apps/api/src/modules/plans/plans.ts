import { Plan } from '@prisma/client';

export interface PlanLimits {
  /** Members, including pending invitations. */
  developers: number;
  /** Connected repositories (where `publicRepositories` > 0: non-public ones only). */
  repositories: number;
  /**
   * Public repositories counted on their own, outside `repositories`
   * (Free: open source). 0: public repositories count as repositories.
   */
  publicRepositories: number;
  /** plan_change calls per calendar month (UTC). */
  briefsPerMonth: number;
  /** AI-checked answers per calendar month on the paid AI key. */
  aiChecksPerMonth: number;
  /** AI PR reviews (inline review comments) per calendar month. */
  aiReviewsPerMonth: number;
  /** PR bot on every repository. */
  prBot: boolean;
  /** PR bot on public repositories, even when `prBot` is off. */
  prBotPublic: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  [Plan.FREE]: {
    developers: 1,
    repositories: 1,
    publicRepositories: 2,
    briefsPerMonth: 50,
    aiChecksPerMonth: 50,
    aiReviewsPerMonth: 20,
    prBot: false,
    prBotPublic: true,
  },
  [Plan.PRO]: {
    developers: 1,
    repositories: 3,
    publicRepositories: 0,
    briefsPerMonth: 1000,
    aiChecksPerMonth: 1000,
    aiReviewsPerMonth: 100,
    prBot: true,
    prBotPublic: true,
  },
  // Team bought before per-developer pricing (no seat count), and the trial.
  [Plan.TEAM]: {
    developers: 10,
    repositories: 5,
    publicRepositories: 0,
    briefsPerMonth: 2000,
    aiChecksPerMonth: 5000,
    aiReviewsPerMonth: 600,
    prBot: true,
    prBotPublic: true,
  },
  // No longer sold: workspaces that bought it keep it until it ends.
  [Plan.GROWTH]: {
    developers: 30,
    repositories: 20,
    publicRepositories: 0,
    briefsPerMonth: 10000,
    aiChecksPerMonth: 15000,
    aiReviewsPerMonth: 1800,
    prBot: true,
    prBotPublic: true,
  },
};

/** Team is priced per developer, with a minimum; above the maximum it's Enterprise. */
export const TEAM_SEAT_PAISE = 69900;
export const TEAM_MIN_SEATS = 3;
export const TEAM_MAX_SEATS = 50;

/**
 * Team limits for a number of paid seats: never below the old flat Team
 * (5 repositories, 2,000 briefs, 5,000 AI checks), growing with the team.
 */
export function teamLimits(seats: number): PlanLimits {
  return {
    developers: seats,
    repositories: Math.max(5, seats),
    publicRepositories: 0,
    briefsPerMonth: Math.max(2000, 300 * seats),
    aiChecksPerMonth: Math.max(5000, 500 * seats),
    aiReviewsPerMonth: AI_REVIEWS_PER_SEAT * seats,
    prBot: true,
    prBotPublic: true,
  };
}

/** Limits of a plan; Team with a seat count is per developer. */
export function limitsFor(plan: Plan, seats?: number | null): PlanLimits {
  return plan === Plan.TEAM && seats ? teamLimits(seats) : PLAN_LIMITS[plan];
}

export const PLAN_LABEL: Record<Plan, string> = {
  [Plan.FREE]: 'Free',
  [Plan.PRO]: 'Pro',
  [Plan.TEAM]: 'Team',
  [Plan.GROWTH]: 'Growth',
};

/** Plans sold online today. */
export const BUYABLE_PLANS = [Plan.PRO, Plan.TEAM];

const FLAT_PRICE_PAISE: Record<Plan, number> = {
  [Plan.FREE]: 0,
  [Plan.PRO]: 79900,
  [Plan.TEAM]: 299900,
  [Plan.GROWTH]: 899900,
};

/**
 * Monthly price in paise, charged by Razorpay: Pro ₹799; Team ₹699 per
 * developer. Team without seats (₹2,999) and Growth (₹8,999) are the old
 * flat prices, kept so time already paid for is credited fairly.
 */
export function priceOf(plan: Plan, seats?: number | null): number {
  if (plan === Plan.TEAM && seats) return seats * TEAM_SEAT_PAISE;
  return FLAT_PRICE_PAISE[plan];
}

/** AI-checked answers in the free trial: enough to judge them, not a free Team. */
export const TRIAL_AI_CHECKS = 300;

/** AI PR reviews: Team gets this many per developer per month. */
export const AI_REVIEWS_PER_SEAT = 60;
/** AI PR reviews in the free trial. */
export const TRIAL_AI_REVIEWS = 60;

/** One payment buys this many days of a plan. */
export const PAID_PERIOD_DAYS = 30;

export const UPGRADE_HINT = 'Upgrade at asksynapse.in/pricing.';

/** What a workspace is entitled to right now. */
export interface EffectivePlan {
  plan: Plan;
  /** Paid Team seats; null for other plans, the old flat Team and the trial. */
  seats: number | null;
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
    seats?: number | null;
    nextPlan?: Plan | null;
    nextSeats?: number | null;
    nextPaidUntil?: Date | null;
  },
  now: Date,
): EffectivePlan {
  const paid =
    workspace.plan !== Plan.FREE &&
    (!workspace.paidUntil || workspace.paidUntil > now);
  if (paid) {
    const seats = seatsOf(workspace.plan, workspace.seats);
    return {
      plan: workspace.plan,
      seats,
      trial: false,
      limits: limitsFor(workspace.plan, seats),
    };
  }
  // A cheaper plan paid for during the last one takes over when it ends.
  if (
    workspace.nextPlan &&
    workspace.nextPlan !== Plan.FREE &&
    workspace.nextPaidUntil &&
    workspace.nextPaidUntil > now
  ) {
    const seats = seatsOf(workspace.nextPlan, workspace.nextSeats);
    return {
      plan: workspace.nextPlan,
      seats,
      trial: false,
      limits: limitsFor(workspace.nextPlan, seats),
    };
  }
  if (workspace.trialEndsAt && workspace.trialEndsAt > now) {
    return {
      plan: Plan.TEAM,
      seats: null,
      trial: true,
      limits: {
        ...PLAN_LIMITS[Plan.TEAM],
        aiChecksPerMonth: TRIAL_AI_CHECKS,
        aiReviewsPerMonth: TRIAL_AI_REVIEWS,
      },
    };
  }
  return {
    plan: Plan.FREE,
    seats: null,
    trial: false,
    limits: PLAN_LIMITS[Plan.FREE],
  };
}

function seatsOf(plan: Plan, seats?: number | null): number | null {
  return plan === Plan.TEAM && seats ? seats : null;
}

/** Usage month key in UTC, e.g. "2026-10". */
export function monthKey(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** First moment of the next UTC month: when monthly usage resets. */
export function nextReset(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** A plan as bought: Team carries its seat count. */
export interface Purchase {
  plan: Plan;
  seats?: number | null;
}

/**
 * What a payment does to a workspace's plan. Team with another seat count
 * counts as another plan here, priced by its seats:
 * - the same plan: adds 30 days after the time left;
 * - a dearer plan (or more seats): starts now, and the time left on the old
 *   plan is turned into days of the new one at the two prices (nothing paid
 *   is lost);
 * - a cheaper plan (or fewer seats) while a dearer one runs: starts when the
 *   current period ends (the current plan keeps going until then).
 */
export function applyPayment(
  ws: {
    plan: Plan;
    paidUntil: Date | null;
    seats?: number | null;
    nextPlan?: Plan | null;
    nextSeats?: number | null;
    nextPaidUntil?: Date | null;
  },
  bought: Purchase,
  now: Date,
): {
  plan: Plan;
  seats: number | null;
  paidUntil: Date;
  nextPlan: Plan | null;
  nextSeats: number | null;
  nextPaidUntil: Date | null;
} {
  const period = PAID_PERIOD_DAYS * DAY_MS;
  const buy = purchase(bought.plan, bought.seats);
  const current = purchase(ws.plan, ws.seats);
  const queuedPlan = ws.nextPlan ? purchase(ws.nextPlan, ws.nextSeats) : null;
  const fresh = (paidUntil: Date) => ({
    plan: buy.plan,
    seats: buy.seats,
    paidUntil,
    nextPlan: null,
    nextSeats: null,
    nextPaidUntil: null,
  });

  const running =
    ws.plan !== Plan.FREE && !!ws.paidUntil && ws.paidUntil > now
      ? ws.paidUntil
      : null;
  if (!running) {
    // Nothing running: a scheduled cheaper plan (if any) is what's live.
    const queued =
      queuedPlan && ws.nextPaidUntil && ws.nextPaidUntil > now
        ? { ...queuedPlan, until: ws.nextPaidUntil }
        : null;
    if (queued && samePurchase(queued, buy))
      return fresh(new Date(queued.until.getTime() + period));
    if (queued)
      return applyPayment(
        { plan: queued.plan, seats: queued.seats, paidUntil: queued.until },
        buy,
        now,
      );
    return fresh(new Date(now.getTime() + period));
  }
  if (samePurchase(current, buy)) {
    return {
      plan: buy.plan,
      seats: buy.seats,
      paidUntil: new Date(running.getTime() + period),
      nextPlan: ws.nextPlan ?? null,
      nextSeats: ws.nextSeats ?? null,
      nextPaidUntil: ws.nextPaidUntil ?? null,
    };
  }
  const price = (p: { plan: Plan; seats: number | null }) =>
    priceOf(p.plan, p.seats);
  if (price(buy) > price(current)) {
    const left = running.getTime() - now.getTime();
    // A cheaper plan already paid for and waiting its turn is credited too;
    // otherwise upgrading would throw that money away.
    const queuedLeft =
      queuedPlan && ws.nextPaidUntil && ws.nextPaidUntil > running
        ? ws.nextPaidUntil.getTime() - running.getTime()
        : 0;
    const credit =
      (left * price(current) +
        (queuedPlan ? queuedLeft * price(queuedPlan) : 0)) /
      price(buy);
    return fresh(new Date(now.getTime() + period + Math.floor(credit)));
  }
  // Cheaper: queue it after the current period (stacking on one already queued).
  const after =
    queuedPlan &&
    samePurchase(queuedPlan, buy) &&
    ws.nextPaidUntil &&
    ws.nextPaidUntil > running
      ? ws.nextPaidUntil
      : running;
  return {
    plan: ws.plan,
    seats: current.seats,
    paidUntil: running,
    nextPlan: buy.plan,
    nextSeats: buy.seats,
    nextPaidUntil: new Date(after.getTime() + period),
  };
}

function purchase(
  plan: Plan,
  seats?: number | null,
): { plan: Plan; seats: number | null } {
  return { plan, seats: seatsOf(plan, seats) };
}

function samePurchase(
  a: { plan: Plan; seats: number | null },
  b: { plan: Plan; seats: number | null },
): boolean {
  return a.plan === b.plan && a.seats === b.seats;
}

const DAY_MS = 24 * 60 * 60 * 1000;
