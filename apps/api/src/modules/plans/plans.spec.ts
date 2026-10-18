import { Plan } from '@prisma/client';

import { effectivePlan, monthKey, nextReset, PLAN_LIMITS } from './plans';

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
      limits: PLAN_LIMITS[Plan.TEAM],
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
});
