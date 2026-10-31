import { cleanSecret } from './razorpay.config';

export interface AiConfig {
  /** Google AI Studio key (GEMINI_API_KEY). Empty: answers are engine-only. */
  geminiApiKey: string;
  /**
   * Paid Gemini key (GEMINI_PAID_API_KEY, billing on): Google doesn't use what
   * it receives to improve its models. Used for paying workspaces; empty:
   * they get the engine's answer (or the free tier for public code).
   */
  geminiPaidApiKey: string;
  /** Paid-key checks per minute, across everyone (protects the bill). */
  paidChecksPerMinute: number;
  /** Model that checks answers; Flash is on the free tier. */
  geminiModel: string;
  /** Tried when the main model is overloaded or rate-limited ('' = none). */
  fallbackModel: string;
  /** AI checks per day (UTC), kept under the key's free quota. */
  checksPerDay: number;
  /** AI checks per minute (free tiers allow only a few). */
  checksPerMinute: number;
}

export default (): { ai: AiConfig } => ({
  ai: {
    geminiApiKey: cleanSecret(process.env.GEMINI_API_KEY),
    geminiPaidApiKey: cleanSecret(process.env.GEMINI_PAID_API_KEY),
    paidChecksPerMinute: Math.max(
      1,
      Number(process.env.AI_PAID_CHECKS_PER_MINUTE ?? 60) || 60,
    ),
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-flash-latest',
    fallbackModel:
      process.env.GEMINI_FALLBACK_MODEL !== undefined
        ? process.env.GEMINI_FALLBACK_MODEL.trim()
        : 'gemini-flash-lite-latest',
    checksPerDay: Math.max(
      0,
      Number(process.env.AI_CHECKS_PER_DAY ?? 200) || 0,
    ),
    checksPerMinute: Math.max(
      1,
      Number(process.env.AI_CHECKS_PER_MINUTE ?? 4) || 4,
    ),
  },
});
