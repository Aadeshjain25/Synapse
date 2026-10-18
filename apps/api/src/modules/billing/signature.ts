import { createHmac, timingSafeEqual } from 'node:crypto';

/** Razorpay Checkout signature: HMAC-SHA256(order_id + "|" + payment_id, key secret), hex. */
export function checkoutSignature(
  orderId: string,
  paymentId: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

/** Constant-time comparison of the expected and received signatures. */
export function validSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  secret: string,
): boolean {
  const expected = Buffer.from(checkoutSignature(orderId, paymentId, secret));
  const received = Buffer.from(signature);
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}
