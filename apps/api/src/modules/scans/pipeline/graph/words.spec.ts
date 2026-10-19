import { parseFile } from './parse-file';

describe('symbol words (comments and strings)', () => {
  it('keeps the words a function says but its name does not', () => {
    const a = parseFile(
      'billing.ts',
      [
        '// Handles Razorpay events.',
        'export function webhook(event: { type: string }) {',
        "  if (event.type === 'payment.captured') return applyPaid();",
        '  /* refund: move the workspace back to Free */',
        '  return null;',
        '}',
        '',
        '/** Plan prices. */',
        'export class Prices {',
        '  /** monthly amount */',
        '  amount = 1;',
        '}',
      ].join('\n'),
    );
    const webhook = a.symbols.find((s) => s.name === 'webhook');
    expect(webhook?.words).toBe(
      'handles razorpay events payment captured refund move the workspace back free',
    );
    // A class keeps only its own leading comment.
    expect(a.symbols.find((s) => s.name === 'Prices')?.words).toBe(
      'plan prices',
    );
  });

  it('a const gets the comment above its statement', () => {
    const a = parseFile(
      'x.ts',
      "// retry budget\nconst LIMIT = 'max-tries';\n",
    );
    expect(a.symbols[0].words).toBe('retry budget max tries');
  });
});
