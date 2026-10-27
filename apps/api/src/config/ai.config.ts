import { cleanSecret } from './razorpay.config';

export interface AiConfig {
  /** Google AI Studio key (GEMINI_API_KEY). Empty: answers are engine-only. */
  geminiApiKey: string;
  /** Model that checks answers; Flash is on the free tier. */
  geminiModel: string;
  /** AI checks per day (UTC), kept under the key's free quota. */
  checksPerDay: number;
}

export default (): { ai: AiConfig } => ({
  ai: {
    geminiApiKey: cleanSecret(process.env.GEMINI_API_KEY),
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    checksPerDay: Math.max(
      0,
      Number(process.env.AI_CHECKS_PER_DAY ?? 200) || 0,
    ),
  },
});
