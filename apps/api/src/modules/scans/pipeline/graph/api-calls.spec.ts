import ts from 'typescript';

import { findApiCalls } from './api-calls';

const hits = (code: string) => {
  const sf = ts.createSourceFile('a.ts', code, ts.ScriptTarget.Latest, true);
  const fn = sf.statements[0] as ts.FunctionDeclaration;
  return findApiCalls(fn.body as ts.Block, sf).map(
    (h) => `${h.kind}:${h.callee}`,
  );
};

describe('findApiCalls', () => {
  it('flags network and database calls inside loops (N+1)', () => {
    expect(
      hits(`async function f(ids) {
        for (const id of ids) { await fetch('/u/' + id); }
        await Promise.all(ids.map((id) => this.prisma.user.findUnique({ where: { id } })));
      }`),
    ).toEqual(['loop:fetch', 'loop:prisma.user.findUnique']);
  });

  it('does not flag a walk where each query needs the previous result', () => {
    expect(
      hits(`async function f(start) {
        let node = start;
        for (let up = 0; up < 3; up++) {
          const parent = await this.prisma.node.findFirst({ where: { id: node.parentId } });
          if (!parent) break;
          node = parent;
        }
        for (const id of ids) { await this.prisma.user.findUnique({ where: { id } }); }
      }`),
    ).toEqual(['loop:prisma.user.findUnique']);
  });

  it('does not flag paging: a query on the page counter, or on what that page loaded', () => {
    expect(
      hits(`async function f(repo) {
        for (let page = 1; page < 10; page++) {
          const batch = await this.github.list(repo, page);
          const known = await this.prisma.commitRef.findMany({
            where: { sha: { in: batch.map((c) => c.sha) } },
          });
        }
        let cursor = 0;
        while (cursor < 500) {
          await this.prisma.row.findMany({ skip: cursor, take: 100 });
          cursor += 100;
        }
        let n = 0;
        do { await this.prisma.row.findMany({ skip: n * 100 }); } while (++n < 5);
        for (const id of ids) { await this.prisma.user.findUnique({ where: { id } }); }
      }`),
    ).toEqual(['loop:prisma.user.findUnique']);
  });

  it('flags the same call repeated with the same arguments', () => {
    expect(
      hits(`async function f() {
        const a = await axios.get('/me');
        const b = await axios.get('/me');
      }`),
    ).toEqual(['repeat:axios.get']);
  });

  it('treats queries batched in one $transaction as a single round trip', () => {
    expect(
      hits(`async function f(ids, rows) {
        await this.prisma.$transaction(ids.map((id) => this.prisma.user.upsert({ where: { id } })));
        await this.prisma.$transaction([
          this.prisma.link.deleteMany({}),
          ...rows.map((r) => this.prisma.row.create({ data: r })),
        ]);
        for (const id of ids) { await this.prisma.$transaction([this.prisma.user.delete({ where: { id } })]); }
      }`),
    ).toEqual(['loop:prisma.user.delete']);
  });

  it('ignores ordinary calls and single requests', () => {
    expect(
      hits(`async function f(items) {
        items.forEach((i) => console.log(i));
        return fetch('/once');
      }`),
    ).toEqual([]);
  });
});
