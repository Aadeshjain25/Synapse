import {
  laterChanges,
  monthYear,
  staleNote,
  type BlameRange,
} from './decision-freshness';

const decision = {
  pullRequest: 141,
  decidedAt: new Date('2026-06-10T00:00:00Z'),
  startLine: 10,
  endLine: 20,
};
const range = (over: Partial<BlameRange>): BlameRange => ({
  startLine: 10,
  endLine: 20,
  sha: 'a'.repeat(40),
  title: 'Fix x',
  pullRequest: 141,
  at: new Date('2026-06-10T00:00:00Z'),
  ...over,
});

describe('decision freshness', () => {
  it('is current when the decision PR still wrote the lines', () => {
    expect(laterChanges(decision, [range({})])).toEqual([]);
  });

  it('flags a later change to the same lines', () => {
    const [c] = laterChanges(decision, [
      range({}),
      range({
        startLine: 15,
        endLine: 16,
        sha: 'b'.repeat(40),
        title: 'Retry twice, not three times',
        pullRequest: 512,
        at: new Date('2026-11-02T00:00:00Z'),
      }),
    ]);
    expect(c).toMatchObject({ pullRequest: 512 });
  });

  it('ignores changes outside the lines, older ones, and same-day follow-ups', () => {
    expect(
      laterChanges(decision, [
        range({
          startLine: 30,
          endLine: 40,
          pullRequest: 9,
          at: new Date('2026-12-01'),
        }),
        range({ pullRequest: 8, at: new Date('2026-01-01') }),
        range({ pullRequest: 7, at: new Date('2026-06-10T12:00:00Z') }),
      ]),
    ).toEqual([]);
  });

  it('counts a change to only part of the lines, and names a commit without a PR by its sha', () => {
    const changes = laterChanges(decision, [
      range({
        startLine: 18,
        endLine: 30,
        sha: 'b'.repeat(40),
        title: 'Hotfix',
        pullRequest: null,
        at: new Date('2026-08-01T00:00:00Z'),
      }),
    ]);
    expect(changes).toHaveLength(1);
    expect(staleNote(changes)).toContain('bbbbbbb "Hotfix" (Aug 2026)');
  });

  it('needs a decision date to judge', () => {
    expect(
      laterChanges({ ...decision, decidedAt: null }, [
        range({ pullRequest: 512, at: new Date('2026-11-02') }),
      ]),
    ).toEqual([]);
  });

  it('lists the newest changes first, deduplicated, at most two', () => {
    const later = (n: number, iso: string, sha: string) =>
      range({ pullRequest: n, at: new Date(iso), sha: sha.repeat(40) });
    const out = laterChanges(decision, [
      later(500, '2026-08-01', 'c'),
      later(510, '2026-10-01', 'd'),
      later(510, '2026-10-01', 'd'),
      later(520, '2026-11-01', 'e'),
    ]);
    expect(out.map((c) => c.pullRequest)).toEqual([520, 510]);
  });

  it('writes a short note with dates', () => {
    expect(monthYear(new Date('2026-11-02T00:00:00Z'))).toBe('Nov 2026');
    expect(staleNote([])).toBeNull();
    expect(
      staleNote([
        {
          sha: 'b'.repeat(40),
          title: 'Retry twice',
          pullRequest: 512,
          at: new Date('2026-11-02T00:00:00Z'),
        },
      ]),
    ).toContain('PR #512 "Retry twice" (Nov 2026)');
  });
});
