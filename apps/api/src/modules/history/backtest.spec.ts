import { backtest, type HistoryChange } from './backtest';

const DAY = 24 * 3600 * 1000;
const NOW = new Date('2026-11-28T00:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);
const change = (
  title: string,
  paths: string[],
  ago: number,
  pr?: number,
): HistoryChange => ({ title, paths, at: daysAgo(ago), pr });

/** Unremarkable changes in a quiet file, so the scored set is big enough. */
const filler = (n: number, from: number) =>
  Array.from({ length: n }, (_, i) =>
    change(`add thing ${i}`, ['src/quiet.ts'], from - i),
  );

describe('backtest', () => {
  it('refuses to score when history is too short', () => {
    const r = backtest([change('add a', ['src/a.ts'], 100)], NOW);
    expect(r).toMatchObject({ status: 'not-enough-history', needed: 20 });
  });

  it('counts caught, false alarms, missed and quiet', () => {
    const history = [
      // Warm-up (first 60 days, not scored): src/hot.ts needs two fixes.
      change('fix crash in parser', ['src/hot.ts'], 260),
      change('fix parser regression', ['src/hot.ts'], 250),
      // Scored, flagged (hot.ts), then fixed again within 60 days: caught.
      change('speed up parser', ['src/hot.ts'], 150, 10),
      change('fix parser edge case', ['src/hot.ts'], 130, 11),
      // Scored, unflagged, then fixed: missed.
      change('add export', ['src/cold.ts'], 145, 12),
      change('fix export bug', ['src/cold.ts'], 120, 13),
      ...filler(20, 110),
      // Inside the last 60 days: too new to know what came next, never scored.
      change('touch hot again', ['src/hot.ts'], 10),
      // Tests and docs never count.
      change('fix test', ['src/hot.spec.ts'], 100),
    ];
    const r = backtest(history, NOW);
    if (r.status !== 'ready') throw new Error(r.status);
    // fix parser edge case (130) is flagged too (hot.ts: 3 fixes before it)
    // but nothing fixes hot.ts after it within 60 days: a false alarm.
    expect(r.flagged).toBe(2);
    expect(r.caught).toBe(1);
    expect(r.falseAlarms).toBe(1);
    expect(r.missed).toBe(1);
    expect(r.scored).toBe(r.flagged + r.missed + r.quiet);
    expect(r.caughtExamples[0]).toMatchObject({
      pr: 10,
      paths: ['src/hot.ts'],
      fix: { pr: 11 },
    });
    expect(r.missedExamples[0]).toMatchObject({ pr: 12, fix: { pr: 13 } });
  });

  it('only counts fixes from the last 180 days', () => {
    const history = [
      change('fix old bug', ['src/a.ts'], 400),
      change('fix older bug', ['src/a.ts'], 390),
      ...filler(25, 330),
      change('refactor a', ['src/a.ts'], 150),
    ];
    const r = backtest(history, NOW);
    if (r.status !== 'ready') throw new Error(r.status);
    expect(r.flagged).toBe(0);
  });

  it('ignores the change itself as its own later fix', () => {
    const history = [
      change('fix a', ['src/a.ts'], 300),
      change('fix a again', ['src/a.ts'], 290),
      ...filler(25, 230),
      change('fix a once more', ['src/a.ts'], 150),
    ];
    const r = backtest(history, NOW);
    if (r.status !== 'ready') throw new Error(r.status);
    expect(r.flagged).toBe(1);
    expect(r.caught).toBe(0);
  });
});
