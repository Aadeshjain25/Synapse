import type { CostEntry, ReviewCost } from './types';

/**
 * USD per 1M tokens (input, output; thinking tokens bill as output).
 * 3.1 Flash-Lite: Google's launch post. 3.5 Flash-Lite: not confirmed on
 * Google's page when written; third-party lists disagree ($0.15/$1.25 vs
 * $0.30/$2.50), so the higher one is used to stay on the safe side.
 * Override any model: REVIEW_PRICE_<MODEL>=in,out (model with - and . as _),
 * e.g. REVIEW_PRICE_GEMINI_3_5_FLASH=1.5,9
 */
const PRICES: Record<string, [number, number]> = {
  'gemini-3.1-flash-lite': [0.25, 1.5],
  'gemini-3.5-flash-lite': [0.3, 2.5],
  'gemini-3.5-flash': [1.5, 9],
  'gemini-2.5-flash-lite': [0.1, 0.4],
  'gemini-2.5-flash': [0.3, 2.5],
};
const UNKNOWN: [number, number] = [0.3, 2.5];

export function priceOf(
  model: string,
  env: Record<string, string | undefined> = process.env,
): [number, number] {
  const override =
    env[`REVIEW_PRICE_${model.toUpperCase().replace(/[-.]/g, '_')}`];
  if (override) {
    const [i, o] = override.split(',').map(Number);
    if (Number.isFinite(i) && Number.isFinite(o)) return [i, o];
  }
  return PRICES[model] ?? UNKNOWN;
}

/** REVIEW_USD_INR, default 88. */
export const usdToInr = (
  env: Record<string, string | undefined> = process.env,
) => (Number(env.REVIEW_USD_INR) > 0 ? Number(env.REVIEW_USD_INR) : 88);

/** Tokens and rupees per model for one review (cached calls cost nothing). */
export class CostMeter {
  private readonly entries = new Map<string, CostEntry>();

  constructor(
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  add(
    model: string,
    inputTokens: number,
    outputTokens: number,
    cached = false,
  ): void {
    const e = this.entries.get(model) ?? {
      model,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      inr: 0,
      cached: 0,
    };
    e.calls += 1;
    e.inputTokens += inputTokens;
    e.outputTokens += outputTokens;
    if (cached) e.cached += 1;
    // What the call cost (or would cost) when it was made: cache hits are
    // still counted, so a resumed run reports the true price per review.
    const [pin, pout] = priceOf(model, this.env);
    e.inr +=
      ((inputTokens * pin + outputTokens * pout) / 1e6) * usdToInr(this.env);
    this.entries.set(model, e);
  }

  summary(): ReviewCost {
    const byModel = [...this.entries.values()];
    return {
      byModel,
      inputTokens: byModel.reduce((s, e) => s + e.inputTokens, 0),
      outputTokens: byModel.reduce((s, e) => s + e.outputTokens, 0),
      inr: byModel.reduce((s, e) => s + e.inr, 0),
      calls: byModel.reduce((s, e) => s + e.calls, 0),
    };
  }
}
