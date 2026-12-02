import { Plan } from '@prisma/client';

import {
  applyPayment,
  effectivePlan,
  monthKey,
  nextReset,
  PLAN_LIMITS,
  priceOf,
  teamLimits,
  TRIAL_AI_CHECKS,
  TRIAL_AI_REVIEWS,
} from './plans';
import { countRepos } from './plans.service';

describe('plans', () => {
  const now = new Date('2026-10-18T12:00:00Z');

  it('a FREE workspace inside its trial gets TEAM limits', () => {
    const eff = effectivePlan(
      { plan: Plan.FREE, trialEndsAt: new Date('2026-10-30T00:00:00Z') },
      now,
    );
    expect(eff).toEqual({
      plan: Plan.TEAM,
      seats: null,
      trial: true,
      limits: {
        ...PLAN_LIMITS[Plan.TEAM],
        aiChecksPerMonth: TRIAL_AI_CHECKS,
        aiReviewsPerMonth: TRIAL_AI_REVIEWS,
      },
    });
  });

  it('after the trial (or with none) a FREE workspace is on FREE', () => {
    for (const trialEndsAt of [new Date('2026-10-01T00:00:00Z'), null]) {
      const eff = effectivePlan({ plan: Plan.FREE, trialEndsAt }, now);
      expect(eff.plan).toBe(Plan.FREE);
      expect(eff.trial).toBe(false);
      expect(eff.limits.prBot).toBe(false);
    }
  });

  it('a paid plan is never shown as a trial', () => {
    const eff = effectivePlan(
      { plan: Plan.GROWTH, trialEndsAt: new Date('2026-10-30T00:00:00Z') },
      now,
    );
    expect(eff.plan).toBe(Plan.GROWTH);
    expect(eff.trial).toBe(false);
  });

  it('a paid plan lapses after paidUntil, back to trial or FREE', () => {
    const lapsed = effectivePlan(
      {
        plan: Plan.TEAM,
        trialEndsAt: null,
        paidUntil: new Date('2026-10-17T00:00:00Z'),
      },
      now,
    );
    expect(lapsed.plan).toBe(Plan.FREE);
    const active = effectivePlan(
      {
        plan: Plan.TEAM,
        trialEndsAt: null,
        paidUntil: new Date('2026-11-17T00:00:00Z'),
      },
      now,
    );
    expect(active).toMatchObject({ plan: Plan.TEAM, trial: false });
  });

  it('usage months are UTC and reset on the 1st', () => {
    expect(monthKey(now)).toBe('2026-10');
    expect(nextReset(now).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(nextReset(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });

  describe('applyPayment', () => {
    const day = 24 * 60 * 60 * 1000;
    const in10 = new Date(now.getTime() + 10 * day);

    it('a first payment runs 30 days from now', () => {
      const r = applyPayment(
        { plan: Plan.FREE, paidUntil: null },
        { plan: Plan.PRO },
        now,
      );
      expect(r.plan).toBe(Plan.PRO);
      expect(r.paidUntil.getTime()).toBe(now.getTime() + 30 * day);
    });

    it('renewing the same plan adds 30 days after the time left', () => {
      const r = applyPayment(
        { plan: Plan.TEAM, paidUntil: in10 },
        { plan: Plan.TEAM },
        now,
      );
      expect(r.paidUntil.getTime()).toBe(in10.getTime() + 30 * day);
    });

    it('upgrading starts now and turns the time left into days of the new plan', () => {
      // 10 days of Pro (₹799) are worth 799/2999 × 10 ≈ 2.66 days of Team.
      const r = applyPayment(
        { plan: Plan.PRO, paidUntil: in10 },
        { plan: Plan.TEAM },
        now,
      );
      expect(r.plan).toBe(Plan.TEAM);
      const extra = (r.paidUntil.getTime() - now.getTime()) / day - 30;
      expect(extra).toBeCloseTo((10 * 799) / 2999, 2);
      expect(r.nextPlan).toBeNull();
    });

    it('downgrading keeps the current plan and starts the cheaper one when it ends', () => {
      const r = applyPayment(
        { plan: Plan.TEAM, paidUntil: in10 },
        { plan: Plan.PRO },
        now,
      );
      expect(r.plan).toBe(Plan.TEAM);
      expect(r.paidUntil).toEqual(in10);
      expect(r.nextPlan).toBe(Plan.PRO);
      expect(r.nextPaidUntil?.getTime()).toBe(in10.getTime() + 30 * day);
      // The scheduled plan takes over after the current one ends.
      const later = new Date(in10.getTime() + day);
      expect(effectivePlan({ ...r, trialEndsAt: null }, later).plan).toBe(
        Plan.PRO,
      );
      expect(effectivePlan({ ...r, trialEndsAt: null }, now).plan).toBe(
        Plan.TEAM,
      );
    });

    it('upgrading also credits a cheaper plan already paid and waiting', () => {
      // Team runs 10 more days, then 30 paid days of Pro wait their turn.
      const r = applyPayment(
        {
          plan: Plan.TEAM,
          paidUntil: in10,
          nextPlan: Plan.PRO,
          nextPaidUntil: new Date(in10.getTime() + 30 * day),
        },
        { plan: Plan.GROWTH },
        now,
      );
      expect(r.plan).toBe(Plan.GROWTH);
      expect(r.nextPlan).toBeNull();
      const extra = (r.paidUntil.getTime() - now.getTime()) / day - 30;
      expect(extra).toBeCloseTo((10 * 2999 + 30 * 799) / 8999, 2);
    });

    it('renewing the cheaper plan once it has taken over stacks on it', () => {
      const queued = {
        plan: Plan.TEAM,
        paidUntil: new Date(now.getTime() - day),
        nextPlan: Plan.PRO,
        nextPaidUntil: in10,
      };
      const r = applyPayment(queued, { plan: Plan.PRO }, now);
      expect(r.plan).toBe(Plan.PRO);
      expect(r.paidUntil.getTime()).toBe(in10.getTime() + 30 * day);
      expect(r.nextPlan).toBeNull();
    });
  });

  describe('Team per developer', () => {
    const day = 24 * 60 * 60 * 1000;
    const in10 = new Date(now.getTime() + 10 * day);

    it('costs ₹699 per seat; the old flat Team and Growth keep their prices', () => {
      expect(priceOf(Plan.TEAM, 3)).toBe(209700);
      expect(priceOf(Plan.TEAM, 10)).toBe(699000);
      expect(priceOf(Plan.TEAM, null)).toBe(299900);
      expect(priceOf(Plan.GROWTH)).toBe(899900);
      expect(priceOf(Plan.PRO, 5)).toBe(79900);
    });

    it('seats set the developers; other limits never drop below the old Team', () => {
      expect(teamLimits(3)).toMatchObject({
        developers: 3,
        repositories: 5,
        briefsPerMonth: 2000,
        aiChecksPerMonth: 5000,
        prBot: true,
      });
      expect(teamLimits(20)).toMatchObject({
        developers: 20,
        repositories: 20,
        briefsPerMonth: 6000,
        aiChecksPerMonth: 10000,
      });
    });

    it('a paid Team with seats gets per-seat limits; the old flat Team keeps 10', () => {
      const until = new Date(now.getTime() + day);
      const seated = effectivePlan(
        { plan: Plan.TEAM, trialEndsAt: null, paidUntil: until, seats: 7 },
        now,
      );
      expect(seated).toMatchObject({ plan: Plan.TEAM, seats: 7 });
      expect(seated.limits.developers).toBe(7);
      const flat = effectivePlan(
        { plan: Plan.TEAM, trialEndsAt: null, paidUntil: until, seats: null },
        now,
      );
      expect(flat).toMatchObject({ seats: null });
      expect(flat.limits.developers).toBe(10);
    });

    it('renewing the same seats stacks 30 days', () => {
      const r = applyPayment(
        { plan: Plan.TEAM, seats: 4, paidUntil: in10 },
        { plan: Plan.TEAM, seats: 4 },
        now,
      );
      expect(r).toMatchObject({ plan: Plan.TEAM, seats: 4, nextPlan: null });
      expect(r.paidUntil.getTime()).toBe(in10.getTime() + 30 * day);
    });

    it('adding seats starts now and credits the days left at the old price', () => {
      const r = applyPayment(
        { plan: Plan.TEAM, seats: 3, paidUntil: in10 },
        { plan: Plan.TEAM, seats: 4 },
        now,
      );
      expect(r).toMatchObject({ plan: Plan.TEAM, seats: 4, nextPlan: null });
      const extra = (r.paidUntil.getTime() - now.getTime()) / day - 30;
      expect(extra).toBeCloseTo((10 * 3) / 4, 2);
    });

    it('fewer seats wait for the current period to end', () => {
      const r = applyPayment(
        { plan: Plan.TEAM, seats: 6, paidUntil: in10 },
        { plan: Plan.TEAM, seats: 3 },
        now,
      );
      expect(r).toMatchObject({
        plan: Plan.TEAM,
        seats: 6,
        paidUntil: in10,
        nextPlan: Plan.TEAM,
        nextSeats: 3,
      });
      const later = new Date(in10.getTime() + day);
      const eff = effectivePlan({ ...r, trialEndsAt: null }, later);
      expect(eff).toMatchObject({ plan: Plan.TEAM, seats: 3 });
    });

    it('an old flat Team (₹2,999) moving to 3 seats (₹2,097) keeps flat Team until it ends', () => {
      const r = applyPayment(
        { plan: Plan.TEAM, seats: null, paidUntil: in10 },
        { plan: Plan.TEAM, seats: 3 },
        now,
      );
      expect(r).toMatchObject({
        seats: null,
        nextPlan: Plan.TEAM,
        nextSeats: 3,
      });
    });

    it('Growth moving to 20 seats (₹13,980) starts now with credit', () => {
      const r = applyPayment(
        { plan: Plan.GROWTH, paidUntil: in10 },
        { plan: Plan.TEAM, seats: 20 },
        now,
      );
      expect(r).toMatchObject({ plan: Plan.TEAM, seats: 20 });
      const extra = (r.paidUntil.getTime() - now.getTime()) / day - 30;
      expect(extra).toBeCloseTo((10 * 8999) / 13980, 2);
    });
  });

  describe('public repositories on Free', () => {
    it('Free allows 1 private and 2 public repositories, PR bot on public only', () => {
      expect(PLAN_LIMITS[Plan.FREE]).toMatchObject({
        repositories: 1,
        publicRepositories: 2,
        prBot: false,
        prBotPublic: true,
      });
    });

    it('on Free public repositories count on their own; elsewhere all count', () => {
      const have = { public: 2, other: 1 };
      expect(countRepos(have, PLAN_LIMITS[Plan.FREE])).toEqual({
        repositories: 1,
        publicRepositories: 2,
      });
      expect(countRepos(have, PLAN_LIMITS[Plan.PRO])).toEqual({
        repositories: 3,
        publicRepositories: 2,
      });
    });
  });
});
