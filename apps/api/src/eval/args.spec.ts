import { repoArgs } from './args';

describe('repoArgs', () => {
  it('keeps the repo after pnpm passes a bare --', () => {
    expect(repoArgs(['--', 'a=x', 'b', '--per-repo', '30'])).toEqual([
      'a=x',
      'b',
    ]);
  });

  it('skips flag values but not the repo after a switch', () => {
    expect(
      repoArgs(['--days', '90', '--any-change', 'a', 'b'], ['--any-change']),
    ).toEqual(['a', 'b']);
  });
});
