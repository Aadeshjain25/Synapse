import { createHmac } from 'node:crypto';

import { checkoutSignature, validSignature } from './signature';

describe('Razorpay checkout signature', () => {
  const secret = 'test_secret';
  const good = createHmac('sha256', secret)
    .update('order_A|pay_B')
    .digest('hex');

  it('is HMAC-SHA256 of "order_id|payment_id" with the key secret', () => {
    expect(checkoutSignature('order_A', 'pay_B', secret)).toBe(good);
  });

  it('accepts only the matching signature', () => {
    expect(validSignature('order_A', 'pay_B', good, secret)).toBe(true);
    expect(validSignature('order_A', 'pay_C', good, secret)).toBe(false);
    expect(validSignature('order_A', 'pay_B', good, 'other')).toBe(false);
    expect(validSignature('order_A', 'pay_B', 'abc', secret)).toBe(false);
  });
});
