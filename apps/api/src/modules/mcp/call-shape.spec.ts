import { argsAt, arityAt, arityProblem } from './call-shape';

describe('call shape', () => {
  it('reads the arity of functions, methods and arrow functions', () => {
    const code = [
      'export function a(x: number, y = 2) {}',
      'class C {',
      '  m(x: string, ...rest: string[]) {}',
      '}',
      'export const f = (x?: number) => x;',
    ].join('\n');
    expect(arityAt('a.ts', code, 'a', 1)).toEqual({ min: 1, max: 2 });
    expect(arityAt('a.ts', code, 'm', 3)).toEqual({ min: 1, max: Infinity });
    expect(arityAt('a.ts', code, 'f', 5)).toEqual({ min: 0, max: 1 });
    expect(arityAt('a.ts', code, 'missing', 1)).toBeNull();
  });

  it('counts the arguments of the call on a line', () => {
    const code = [
      'const r = login(user);',
      'svc.save(a, b, c);',
      'go(...args);',
    ].join('\n');
    expect(argsAt('b.ts', code, 'login', 1)).toBe(1);
    expect(argsAt('b.ts', code, 'save', 2)).toBe(3);
    expect(argsAt('b.ts', code, 'go', 3)).toBeNull();
  });

  it('reports callers the new signature breaks, not ones already wrong', () => {
    expect(arityProblem({ min: 1, max: 1 }, { min: 2, max: 2 }, 1)).toBe(
      'passes 1 argument, now takes 2',
    );
    expect(arityProblem({ min: 1, max: 1 }, { min: 1, max: 2 }, 1)).toBeNull();
    expect(arityProblem({ min: 2, max: 2 }, { min: 2, max: 3 }, 1)).toBeNull();
  });
});
