import { buildVocabulary } from './vocabulary';

describe('buildVocabulary', () => {
  const files = [
    { id: 'a', path: 'apps/api/src/modules/auth/auth.controller.ts' },
    { id: 'b', path: 'apps/api/src/modules/auth/auth.controller.spec.ts' },
  ];
  it('lists areas and the most-used real names, skipping tests and unused code', () => {
    const text = buildVocabulary('acme/shop', files, [
      {
        fileId: 'a',
        qualifiedName: 'AuthController.refresh',
        kind: 'METHOD',
        exported: false,
        usedBy: 3,
      },
      {
        fileId: 'a',
        qualifiedName: 'CREDENTIAL_LIMIT',
        kind: 'VARIABLE',
        exported: true,
        usedBy: 9,
      },
      {
        fileId: 'a',
        qualifiedName: 'unusedThing',
        kind: 'FUNCTION',
        exported: true,
        usedBy: 0,
      },
      {
        fileId: 'b',
        qualifiedName: 'makeUser',
        kind: 'FUNCTION',
        exported: true,
        usedBy: 5,
      },
    ]);
    expect(text).toContain('apps/api/modules/auth');
    expect(text).toContain('CREDENTIAL_LIMIT, AuthController.refresh');
    expect(text).not.toContain('unusedThing');
    expect(text).not.toContain('makeUser');
  });

  it('stays within its size budget on a big repo', () => {
    const symbols = Array.from({ length: 5000 }, (_, i) => ({
      fileId: 'a',
      qualifiedName: `someLongFunctionName${i}`,
      kind: 'FUNCTION',
      exported: true,
      usedBy: 1,
    }));
    expect(
      buildVocabulary('acme/big', files, symbols).length,
    ).toBeLessThanOrEqual(4800);
  });
});
