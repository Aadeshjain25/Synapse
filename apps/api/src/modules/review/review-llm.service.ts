import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RepositoryVisibility } from '@prisma/client';

import type { AiConfig } from '../../config/ai.config';
import { PlansService } from '../plans/plans.service';
import { BudgetedClient, capFromEnv, DailyBudget } from './budget';
import { parseSwitch } from './flags';
import { GeminiClient, type LlmClient } from './llm';

export type KeyChoice =
  | { ok: true; tier: 'paid' | 'free'; llm: LlmClient }
  | { ok: false; reason: string };

/** REVIEW_PR_BOT: AI review and @synapse chat on PRs (default off). */
export const reviewBotEnabled = (
  env: Record<string, string | undefined> = process.env,
) => parseSwitch(env.REVIEW_PR_BOT, false);

/**
 * Which Gemini key a PR review or chat uses. Paying (and trialling)
 * workspaces: the paid key, under the daily ₹ cap. Everyone else: the free
 * key, public repositories only. Private code never goes to the free key
 * (Google may use free-tier data), same rule as answer checks.
 */
@Injectable()
export class ReviewLlmService {
  private readonly logger = new Logger(ReviewLlmService.name);
  readonly budget: DailyBudget;
  private paid?: LlmClient;
  private free?: LlmClient;

  constructor(
    private readonly config: ConfigService,
    private readonly plans: PlansService,
  ) {
    this.budget = new DailyBudget(capFromEnv());
  }

  private get ai(): AiConfig {
    return this.config.getOrThrow<AiConfig>('ai');
  }

  private paidClient(): LlmClient {
    this.paid ??= new BudgetedClient(
      new GeminiClient({
        apiKey: this.ai.geminiPaidApiKey,
        rpm: this.ai.paidChecksPerMinute,
        beforeCall: this.budget.assert,
      }),
      this.budget,
    );
    return this.paid;
  }

  private freeClient(): LlmClient {
    this.free ??= new GeminiClient({
      apiKey: this.ai.geminiApiKey,
      rpm: this.ai.checksPerMinute,
    });
    return this.free;
  }

  async choose(repo: {
    workspaceId: string;
    visibility: RepositoryVisibility;
  }): Promise<KeyChoice> {
    const paidPlan = await this.plans.paidPlan(repo.workspaceId);
    if (paidPlan && this.ai.geminiPaidApiKey) {
      if (this.budget.cap > 0 && this.budget.spent >= this.budget.cap) {
        this.logger.warn(`AI review daily cap reached (₹${this.budget.cap})`);
        return {
          ok: false,
          reason:
            'the daily AI spending cap is reached; it resets at 00:00 UTC',
        };
      }
      return { ok: true, tier: 'paid', llm: this.paidClient() };
    }
    if (repo.visibility !== RepositoryVisibility.PUBLIC)
      return {
        ok: false,
        reason: paidPlan
          ? 'AI review for private code needs the paid AI key, which is not configured'
          : 'AI review on private repositories needs a paid plan',
      };
    if (!this.ai.geminiApiKey)
      return { ok: false, reason: 'AI review is not configured' };
    return { ok: true, tier: 'free', llm: this.freeClient() };
  }
}
