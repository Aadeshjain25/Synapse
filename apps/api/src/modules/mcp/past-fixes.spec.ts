import { pastFixNotes } from './past-fixes';

describe('pastFixNotes', () => {
  const history = [
    { title: 'fix: login redirect loop', paths: ['src/auth/login.ts'], pr: 84 },
    { title: 'fix(auth): session expiry', paths: ['src/auth/login.ts'] },
    { title: 'feat: add sso', paths: ['src/auth/login.ts'] },
    { title: 'fix typo in readme', paths: ['src/auth/login.ts'] },
    { title: 'fix: crash in parseRows', paths: ['src/csv.ts'] },
  ];

  it('flags a file that needed several fixes, latest first', () => {
    expect(
      pastFixNotes(
        [{ path: 'src/auth/login.ts', functions: ['signIn'] }],
        history,
      ),
    ).toEqual([
      'src/auth/login.ts needed 2 bug fixes in the last 6 months; latest: "fix: login redirect loop" (PR #84). Re-check the cases those fixes covered.',
    ]);
  });

  it('flags a single fix when it names the changed function', () => {
    expect(
      pastFixNotes([{ path: 'src/csv.ts', functions: ['parseRows'] }], history),
    ).toEqual([
      'src/csv.ts was fixed before in the same code: "fix: crash in parseRows". Make sure this change doesn\'t bring that bug back.',
    ]);
  });

  it('ignores fixes older than six months', () => {
    const old = new Date('2025-01-01');
    expect(
      pastFixNotes(
        [{ path: 'src/a.ts', functions: [] }],
        [
          { title: 'fix: one', paths: ['src/a.ts'], at: old },
          { title: 'fix: two', paths: ['src/a.ts'], at: old },
        ],
        5,
        new Date('2026-11-28'),
      ),
    ).toEqual([]);
  });

  it('stays quiet for one unrelated fix', () => {
    expect(
      pastFixNotes([{ path: 'src/csv.ts', functions: ['other'] }], history),
    ).toEqual([]);
  });
});
