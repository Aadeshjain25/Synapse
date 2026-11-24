import { cleanSubject, scoreCase, summarize, toCase } from './cases';

const commit = (subject: string, paths: string[], parents = ['p1']) => ({
  sha: 's1',
  parents,
  subject,
  paths,
});

describe('toCase', () => {
  it('keeps a real change and its source files, without tests', () => {
    const c = toCase(
      'r',
      commit('feat(auth): add rate limiting to login (#12)', [
        'src/auth/auth.controller.ts',
        'src/auth/auth.controller.spec.ts',
      ]),
    );
    expect(c).toEqual({
      repo: 'r',
      sha: 's1',
      parent: 'p1',
      task: 'add rate limiting to login',
      expected: ['src/auth/auth.controller.ts'],
    });
  });

  it('skips merges, maintenance and tiny subjects', () => {
    expect(
      toCase('r', commit('add a thing here', ['a.ts'], ['p1', 'p2'])),
    ).toBeNull();
    expect(toCase('r', commit('bump typescript to 5.9', ['a.ts']))).toBeNull();
    expect(toCase('r', commit('update dev dependencies', ['a.ts']))).toBeNull();
    expect(toCase('r', commit('fix bug', ['a.ts']))).toBeNull();
    expect(
      toCase('r', commit('add docs for the cli', ['README.md'])),
    ).toBeNull();
  });
});

describe('cleanSubject', () => {
  it('drops the conventional prefix and PR number', () => {
    expect(cleanSubject('fix(scans): re-queue cut scans (#108)')).toBe(
      're-queue cut scans',
    );
  });
});

describe('scoreCase / summarize', () => {
  it('scores ranks and recall', () => {
    const s = scoreCase(['x.ts', 'a.ts', 'y.ts', 'b.ts'], ['a.ts', 'b.ts']);
    expect(s).toMatchObject({
      hit1: false,
      hit3: true,
      hit5: true,
      firstRank: 2,
      rr: 0.5,
      recall5: 1,
    });
    const miss = scoreCase(['x.ts'], ['a.ts']);
    expect(summarize([s, miss])).toEqual({
      cases: 2,
      hit1: 0,
      hit3: 50,
      hit5: 50,
      recall5: 50,
      mrr: 0.25,
    });
  });
});
