import { keyLines, lineAt, numbered, outline, signatureOf } from './code';

const src = [
  "import { Throttle } from '@nestjs/throttler';", // 1
  '', // 2
  'const CREDENTIAL_LIMIT = { default: { limit: 5, ttl: 60_000 } };', // 3
  '', // 4
  "@Controller('auth')", // 5
  'export class AuthController {', // 6
  '  /** Rotates the session. */', // 7
  "  @Post('refresh')", // 8
  '  @ApiOkResponse({', // 9
  '    type: AuthResponseDto,', // 10
  '  })', // 11
  '  async refresh(', // 12
  '    @Req() req: Request,', // 13
  '  ): Promise<AuthResponseDto> {', // 14
  '    const token = req.cookies.refresh;', // 15
  '    return this.auth.refresh(token);', // 16
  '  }', // 17
  '}', // 18
];

describe('signatureOf', () => {
  it('skips decorators (even multi-line) and comments, joins wrapped params', () => {
    expect(signatureOf(src, 7)).toBe(
      'async refresh( @Req() req: Request, ): Promise<AuthResponseDto>',
    );
    expect(signatureOf(src, 5)).toBe('export class AuthController');
    expect(signatureOf(src, 3)).toBe(
      'const CREDENTIAL_LIMIT = { default: { limit: 5, ttl: 60_000 } };',
    );
  });
});

describe('numbered', () => {
  it('numbers lines and removes common indentation', () => {
    expect(numbered(src, 15, 17)).toBe(
      [
        '15    const token = req.cookies.refresh;',
        '16    return this.auth.refresh(token);',
        '17  }',
      ].join('\n'),
    );
  });
});

describe('outline', () => {
  it('nests members under their class with signatures and usage', () => {
    expect(
      outline(
        [
          {
            qualifiedName: 'AuthController.refresh',
            kind: 'METHOD',
            startLine: 7,
            endLine: 17,
            exported: false,
            usedBy: 0,
          },
          {
            qualifiedName: 'AuthController',
            kind: 'CLASS',
            startLine: 5,
            endLine: 18,
            exported: true,
            usedBy: 2,
          },
        ],
        src,
      ),
    ).toEqual([
      'L5-18  export class AuthController  · exported, used by 2',
      '  L7-17  async refresh( @Req() req: Request, ): Promise<AuthResponseDto>',
    ]);
  });

  it('falls back to kind + name without source', () => {
    expect(
      outline(
        [
          {
            qualifiedName: 'hash',
            kind: 'FUNCTION',
            startLine: 3,
            endLine: 3,
            exported: true,
            usedBy: 0,
          },
        ],
        null,
      ),
    ).toEqual(['L3  function hash  · exported']);
  });
});

describe('keyLines / lineAt', () => {
  it('finds lines inside a symbol that mention the task', () => {
    expect(keyLines(src, 12, 17, ['refresh', 'cookie'])).toEqual([
      { line: 15, text: 'const token = req.cookies.refresh;' },
      { line: 16, text: 'return this.auth.refresh(token);' },
    ]);
    expect(keyLines(src, 12, 17, ['api'])).toEqual([]);
    expect(lineAt(src, 16)).toBe('return this.auth.refresh(token);');
    expect(lineAt(null, 1)).toBe('');
  });
});
