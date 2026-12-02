import { BudgetExceededError, type LlmAnswer, type LlmClient } from './llm';
import { priceOf, usdToInr } from './pricing';

/**
 * Daily spending cap on the paid Gemini key (REVIEW_DAILY_CAP_INR, default
 * ₹500), across all workspaces. Kept in memory per API process and reset at
 * UTC midnight: one process runs the PR bot today; with several, each gets
 * the full cap (documented, deliberately simple).
 */
export class DailyBudget {
  private day = '';
  private spentInr = 0;

  constructor(
    private readonly capInr: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private roll(): void {
    const today = this.now().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.spentInr = 0;
    }
  }

  get spent(): number {
    this.roll();
    return this.spentInr;
  }

  get cap(): number {
    return this.capInr;
  }

  add(inr: number): void {
    this.roll();
    this.spentInr += inr;
  }

  /** GeminiClient's beforeCall hook: refuse once today's spend reached the cap. */
  assert = (): void => {
    if (this.capInr > 0 && this.spent >= this.capInr)
      throw new BudgetExceededError(
        `Daily AI review cap reached (₹${this.capInr.toFixed(0)})`,
      );
  };
}

export function capFromEnv(
  env: Record<string, string | undefined> = process.env,
): number {
  const n = Number(env.REVIEW_DAILY_CAP_INR);
  return env.REVIEW_DAILY_CAP_INR?.trim() && Number.isFinite(n) ? n : 500;
}

/** Adds what each call cost (price table, ₹) to the budget. */
export class BudgetedClient implements LlmClient {
  constructor(
    private readonly inner: LlmClient,
    private readonly budget: DailyBudget,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  async complete(model: string, prompt: string): Promise<LlmAnswer> {
    this.budget.assert();
    const answer = await this.inner.complete(model, prompt);
    if (!answer.cached) {
      const [pin, pout] = priceOf(model, this.env);
      this.budget.add(
        ((answer.inputTokens * pin + answer.outputTokens * pout) / 1e6) *
          usdToInr(this.env),
      );
    }
    return answer;
  }
}
