import { cleanSecret } from './razorpay.config';

describe('cleanSecret', () => {
  it('strips spaces, newlines and wrapping quotes from pasted keys', () => {
    expect(cleanSecret('  abc123 \n')).toBe('abc123');
    expect(cleanSecret('"abc123"')).toBe('abc123');
    expect(cleanSecret("'abc123'")).toBe('abc123');
    expect(cleanSecret(' "abc123" ')).toBe('abc123');
    expect(cleanSecret(undefined)).toBe('');
  });

  it('leaves a clean value alone', () => {
    expect(cleanSecret('rzp_test_Abc123')).toBe('rzp_test_Abc123');
  });
});
