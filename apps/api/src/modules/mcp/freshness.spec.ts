import { age, freshnessNote } from './freshness';

const now = new Date('2026-10-18T12:00:00Z');
const base = {
  sha: 'a1b2c3d4e5f6',
  branch: 'main',
  scannedAt: new Date('2026-10-18T11:48:00Z'),
  now,
};

describe('age', () => {
  it('says how long ago, in words', () => {
    expect(age(new Date('2026-10-18T11:59:40Z'), now)).toBe('just now');
    expect(age(new Date('2026-10-18T11:48:00Z'), now)).toBe('12 min ago');
    expect(age(new Date('2026-10-18T07:00:00Z'), now)).toBe('5 h ago');
    expect(age(new Date('2026-10-14T12:00:00Z'), now)).toBe('4 days ago');
  });
});

describe('freshnessNote', () => {
  it('up to date', () => {
    expect(
      freshnessNote({
        ...base,
        freshness: { kind: 'current', against: 'head' },
      }),
    ).toBe(
      'Synapse scan a1b2c3d of main, 12 min ago · up to date with your HEAD.',
    );
  });

  it('behind: lists changed files and says a rescan is queued', () => {
    const note = freshnessNote({
      ...base,
      freshness: {
        kind: 'behind',
        against: 'branch',
        commits: 3,
        changed: Array.from({ length: 10 }, (_, i) => `src/f${i}.ts`),
        rescanQueued: true,
      },
    });
    expect(note).toContain(
      '⚠ Synapse scan a1b2c3d of main, 12 min ago is 3 commits behind main.',
    );
    expect(note).toContain('src/f7.ts (+2 more)');
    expect(note).not.toContain('src/f8.ts');
    expect(note).toContain('A rescan is queued.');
  });

  it('behind with no mapped files changed', () => {
    expect(
      freshnessNote({
        ...base,
        freshness: {
          kind: 'behind',
          against: 'head',
          commits: 1,
          changed: [],
          rescanQueued: false,
        },
      }),
    ).toContain('1 commit behind your HEAD. No mapped files changed since');
  });

  it('unpushed HEAD and unchecked', () => {
    expect(
      freshnessNote({ ...base, freshness: { kind: 'unknown-head' } }),
    ).toContain(
      "Your HEAD isn't on GitHub (unpushed commits or locally applied patches)",
    );
    expect(
      freshnessNote({
        ...base,
        sha: null,
        scannedAt: null,
        freshness: { kind: 'unchecked' },
      }),
    ).toBe('Synapse scan latest of main.');
  });
});

describe('freshnessNote without quoted code (0046)', () => {
  it('skips the "code quoted above" advice', () => {
    const note = freshnessNote({
      sha: 'abcdef1234',
      branch: 'main',
      scannedAt: null,
      now: new Date(),
      quoted: false,
      freshness: {
        kind: 'behind',
        against: 'branch',
        commits: 2,
        changed: ['a.ts'],
        rescanQueued: false,
      },
    });
    expect(note).toContain('Changed since: a.ts. Re-check line numbers');
    expect(note).not.toContain('quoted');
  });
});

describe('freshnessNote when the agent is behind the scan', () => {
  it('head-behind: says the user has not pulled and asks before pulling', () => {
    const note = freshnessNote({
      ...base,
      freshness: { kind: 'head-behind', commits: 3, changed: ['src/a.ts'] },
    });
    expect(note).toContain(
      "⚠ Your HEAD is 3 commits behind main (Synapse scan a1b2c3d of main, 12 min ago): teammates' changes you haven't pulled.",
    );
    expect(note).toContain('Changed: src/a.ts. Code quoted from those files');
    expect(note).toContain('Ask the user before running `git pull`');
    expect(note).not.toContain('scan a1b2c3d of main, 12 min ago is');
  });

  it('diverged: counts both sides', () => {
    const note = freshnessNote({
      ...base,
      quoted: false,
      freshness: { kind: 'diverged', ahead: 1, behind: 2, changed: [] },
    });
    expect(note).toContain(
      "you have 1 commit it doesn't, and it has 2 commits you haven't pulled.",
    );
    expect(note).not.toContain('Changed:');
  });
});
