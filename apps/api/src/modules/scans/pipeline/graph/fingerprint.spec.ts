import ts from 'typescript';

import { fingerprint } from './fingerprint';

const body = (code: string) => {
  const sf = ts.createSourceFile('a.ts', code, ts.ScriptTarget.Latest, true);
  const fn = sf.statements[0] as ts.FunctionDeclaration;
  return fn.body as ts.Block;
};

describe('fingerprint', () => {
  it('matches copies with renamed locals and different literals', () => {
    const a = fingerprint(
      body('function a(x) { const y = x * 2; return format(y, "a"); }'),
    );
    const b = fingerprint(
      body('function b(n) { const m = n * 2; return format(m, "zzz"); }'),
    );
    expect(a.hash).toBe(b.hash);
    expect(a.tokenCount).toBeGreaterThan(5);
  });

  it('keeps callee and property names, so different APIs differ', () => {
    const a = fingerprint(body('function a(u) { return sendEmail(u.email); }'));
    const b = fingerprint(
      body('function b(u) { return deleteUser(u.email); }'),
    );
    const c = fingerprint(body('function c(u) { return sendEmail(u.phone); }'));
    expect(a.hash).not.toBe(b.hash);
    expect(a.hash).not.toBe(c.hash);
  });

  it('produces shingles for near-duplicate search', () => {
    const print = fingerprint(
      body('function a() { if (x) { return 1; } return 2; }'),
    );
    expect(print.shingles.length).toBeGreaterThan(0);
    expect(print.shingles.every((n) => Number.isInteger(n) && n >= 0)).toBe(
      true,
    );
  });
});
