export interface RazorpayConfig {
  /** True only when both keys are set. Otherwise billing routes return 503. */
  enabled: boolean;
  /** Public key id (rzp_test_… / rzp_live_…); safe to send to the browser. */
  keyId: string;
  /** Secret: signs requests and verifies payments. Never leaves the API. */
  keySecret: string;
  /** Webhook secret set in Razorpay → Webhooks. Empty: webhook returns 503. */
  webhookSecret: string;
}

export default (): { razorpay: RazorpayConfig } => {
  const keyId = process.env.RAZORPAY_KEY_ID ?? '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET ?? '';
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET ?? '';
  return {
    razorpay: {
      keyId,
      keySecret,
      webhookSecret,
      enabled: !!keyId && !!keySecret,
    },
  };
};
