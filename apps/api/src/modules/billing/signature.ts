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

/** Razorpay webhook signature: HMAC-SHA256 of the raw request body, hex. */
export function validWebhookSignature(
  rawBody: Buffer,
  signature: string,
  secret: string,
): boolean {
  const expected = Buffer.from(
    createHmac('sha256', secret).update(rawBody).digest('hex'),
  );
  const received = Buffer.from(signature);
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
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
