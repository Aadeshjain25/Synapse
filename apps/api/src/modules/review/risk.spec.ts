import type { FileReviewInput } from './context';
import { routeRisk } from './risk';

const input = (path: string, added: string[]): FileReviewInput =>
  ({
    path,
    diff: {
      added: added.map((text, i) => ({ line: i + 1, text })),
      removed: [],
    },
    functions: [],
    newLines: added,
  }) as unknown as FileReviewInput;

describe('routeRisk', () => {
  it('routes permission and SQL changes to the security pass', () => {
    expect(
      routeRisk(input('src/teams.ts', ['if (!hasRole(user, "admin")) return;']))
        .security,
    ).toBe(true);
    expect(
      routeRisk(
        input('db.py', ['cur.execute("SELECT * FROM t WHERE id=" + id)']),
      ).security,
    ).toBe(true);
  });

  it('does not treat regex .exec() or translations as security code', () => {
    expect(
      routeRisk(input('src/parse.ts', ['const m = /x/.exec(text);'])).security,
    ).toBe(false);
    expect(
      routeRisk(input('messages_lt.properties', ['login=Prisijungti']))
        .security,
    ).toBe(false);
  });

  it('marks async-heavy code only with several signals', () => {
    expect(routeRisk(input('a.ts', ['await f();'])).concurrency).toBe(false);
    expect(
      routeRisk(
        input('q.ts', [
          'await Promise.all(jobs.map(run));',
          'mutex.lock();',
          'await queue.add(x);',
        ]),
      ).concurrency,
    ).toBe(true);
  });
});
