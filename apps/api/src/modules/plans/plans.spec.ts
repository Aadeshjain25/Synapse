import { Plan } from '@prisma/client';

import {
  applyPayment,
  effectivePlan,
  monthKey,
  nextReset,
  PLAN_LIMITS,
  TRIAL_AI_CHECKS,
} from './plans';

describe('plans', () => {
  const now = new Date('2026-10-18T12:00:00Z');

  it('a FREE workspace inside its trial gets TEAM limits', () => {
    const eff = effectivePlan(
      { plan: Plan.FREE, trialEndsAt: new Date('2026-10-30T00:00:00Z') },
      now,
    );
    expect(eff).toEqual({
      plan: Plan.TEAM,
      trial: true,
      limits: { ...PLAN_LIMITS[Plan.TEAM], aiChecksPerMonth: TRIAL_AI_CHECKS },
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
        Plan.PRO,
        now,
      );
      expect(r.plan).toBe(Plan.PRO);
      expect(r.paidUntil.getTime()).toBe(now.getTime() + 30 * day);
    });

    it('renewing the same plan adds 30 days after the time left', () => {
      const r = applyPayment(
        { plan: Plan.TEAM, paidUntil: in10 },
        Plan.TEAM,
        now,
      );
      expect(r.paidUntil.getTime()).toBe(in10.getTime() + 30 * day);
    });

    it('upgrading starts now and turns the time left into days of the new plan', () => {
      // 10 days of Pro (₹799) are worth 799/2999 × 10 ≈ 2.66 days of Team.
      const r = applyPayment(
        { plan: Plan.PRO, paidUntil: in10 },
        Plan.TEAM,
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
        Plan.PRO,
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
        Plan.GROWTH,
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
      const r = applyPayment(queued, Plan.PRO, now);
      expect(r.plan).toBe(Plan.PRO);
      expect(r.paidUntil.getTime()).toBe(in10.getTime() + 30 * day);
      expect(r.nextPlan).toBeNull();
    });
  });
});
