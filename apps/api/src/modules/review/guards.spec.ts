import { parseUnifiedDiff } from '../mcp/diff';
import { buildFileInput } from './context';
import { droppedGuards } from './guards';
import { MemorySource, wholeFileDiff } from './testing';

async function inputFor(path: string, oldText: string, newText: string) {
  const [diff] = parseUnifiedDiff(wholeFileDiff(path, oldText, newText));
  return buildFileInput(
    new MemorySource({ [path]: oldText }, { [path]: newText }),
    diff,
    {
      enabled: false,
      tokenBudget: 0,
    },
  );
}

describe('droppedGuards', () => {
  it('flags a removed permission check', async () => {
    const oldText = [
      'export async function deleteTeam(user: User, id: string) {',
      '  if (!can(user, "delete", id)) throw new Forbidden();',
      '  await db.team.delete({ where: { id } });',
      '  log(id);',
      '}',
    ].join('\n');
    const newText = [
      'export async function deleteTeam(user: User, id: string) {',
      '  await db.team.delete({ where: { id } });',
      '  audit(id);',
      '}',
    ].join('\n');
    const findings = droppedGuards(
      await inputFor('src/teams.ts', oldText, newText),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      origin: 'dropped-guard',
      severity: 'high',
      file: 'src/teams.ts',
    });
    expect(findings[0].issue).toContain('permission check');
  });

  it('ignores a guard that was only reworded or moved inside the function', async () => {
    const oldText =
      'function f(u) {\n  if (!can(u, "x")) return null;\n  return go(u);\n}';
    const newText =
      'function f(u) {\n  const ok = can(u, "x");\n  if (!ok) return null;\n  return go(u);\n}';
    expect(droppedGuards(await inputFor('src/f.ts', oldText, newText))).toEqual(
      [],
    );
  });

  it('flags protectedProcedure → publicProcedure', async () => {
    const oldText =
      'export const r = router({\n  list: protectedProcedure.query(() => all()),\n});';
    const newText =
      'export const r = router({\n  list: publicProcedure.query(() => all()),\n});';
    const findings = droppedGuards(
      await inputFor('src/router.ts', oldText, newText),
    );
    expect(findings[0].issue).toContain('publicProcedure');
    expect(findings[0].line).toBe(2);
  });

  it('flags a removed early refusal in Java', async () => {
    const oldText = [
      'class A {',
      '  public void handle(Request r) {',
      '    if (r.getUser() == null) {',
      '      throw new UnauthorizedException("login");',
      '    }',
      '    process(r);',
      '  }',
      '}',
    ].join('\n');
    const newText = [
      'class A {',
      '  public void handle(Request r) {',
      '    process(r);',
      '    done();',
      '  }',
      '}',
    ].join('\n');
    const findings = droppedGuards(
      await inputFor('src/A.java', oldText, newText),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].issue).toMatch(/early refusal|permission/);
  });
});
