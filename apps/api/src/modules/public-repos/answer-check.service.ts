import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AiConfig } from '../../config/ai.config';
import {
  buildPrompt,
  buildSummaryPrompt,
  buildSnippets,
  validateCheck,
  type Candidate,
  type CheckResult,
} from './answer-check';

/** busy = the free per-minute limit is hit; try again in a minute. */
export type CheckStatus = 'checked' | 'limit' | 'busy' | 'off' | 'error';

/** Least thinking each model family allows (Gemini 3: a level; 2.5: a budget). */
export const thinkingFor = (model: string): Record<string, unknown> =>
  /gemini-2\./.test(model)
    ? { thinkingBudget: 0 }
    : { thinkingLevel: /lite/.test(model) ? 'minimal' : 'low' };

/** Answers kept in memory (repo + commit + question). */
const CACHE_SIZE = 1000;
/** Files whose code the model sees. */
const CHECK_FILES = 6;
/** Per model: a slow model gives way to the fallback instead of failing. */
const TIMEOUT_MS = 20_000;

/**
 * The AI check behind public repo answers: Gemini reads the engine's
 * candidate snippets and picks the ones that answer the question. Free tier,
 * so a daily budget (AI_CHECKS_PER_DAY) keeps us under Google's quota; when
 * it's used up, or the key is missing, answers stay engine-only and say so.
 */
@Injectable()
export class AnswerCheckService {
  private readonly logger = new Logger(AnswerCheckService.name);
  private readonly cache = new Map<string, CheckResult>();
  private day = '';
  private used = 0;
  /** Start times of checks in the last minute (free tier: a few per minute). */
  private recent: number[] = [];
  /** After a 429, wait until this time before asking Google again. */
  private coolUntil = 0;

  constructor(private readonly config: ConfigService) {}

  /** One line in the logs at startup: whether AI checks are on, and how. */
  onModuleInit(): void {
    const ai = this.ai;
    this.logger.log(
      this.enabled
        ? `AI checks on: ${ai.geminiModel}${ai.fallbackModel ? ` (fallback ${ai.fallbackModel})` : ''}, ${ai.checksPerDay}/day, ${ai.checksPerMinute}/min`
        : `AI checks off: ${ai.geminiApiKey ? 'AI_CHECKS_PER_DAY is 0' : 'GEMINI_API_KEY is not set'}`,
    );
  }

  private get ai(): AiConfig {
    return this.config.getOrThrow<AiConfig>('ai');
  }

  get enabled(): boolean {
    return !!this.ai.geminiApiKey && this.ai.checksPerDay > 0;
  }

  cached(key: string): CheckResult | undefined {
    const hit = this.cache.get(key);
    if (hit) {
      // Refresh its place: the cache drops the least recently used first.
      this.cache.delete(key);
      this.cache.set(key, hit);
    }
    return hit;
  }

  /** Whether a check can run today (and counts it if so). */
  /** Whether a check can run now: 'ok' (and counts it), 'busy' or 'limit'. */
  private take(): 'ok' | 'busy' | 'limit' {
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.used = 0;
    }
    if (this.used >= this.ai.checksPerDay) return 'limit';
    if (now < this.coolUntil) return 'busy';
    this.recent = this.recent.filter((t) => now - t < 60_000);
    if (this.recent.length >= this.ai.checksPerMinute) return 'busy';
    this.recent.push(now);
    this.used += 1;
    return 'ok';
  }

  private callGemini(
    model: string,
    prompt: string,
    thinking = true,
  ): Promise<Response> {
    return fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.ai.geminiApiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            // Picking from given snippets needs little thinking, and thinking
            // is what made free models time out.
            ...(thinking ? { thinkingConfig: thinkingFor(model) } : {}),
          },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
  }

  async check(
    key: string,
    question: string,
    candidates: Candidate[],
    loadSource: (path: string) => Promise<string[] | null>,
  ): Promise<{ status: CheckStatus; result?: CheckResult }> {
    const hit = this.cached(key);
    if (hit) return { status: 'checked', result: hit };
    if (!this.enabled) return { status: 'off' };
    if (!candidates.length) return { status: 'error' };
    const slot = this.take();
    if (slot !== 'ok') return { status: slot };

    try {
      const sources = new Map<string, string[]>();
      await Promise.all(
        candidates.slice(0, CHECK_FILES).map(async (c) => {
          const lines = await loadSource(c.path).catch(() => null);
          if (lines) sources.set(c.path, lines);
        }),
      );
      const snippets = buildSnippets(candidates.slice(0, CHECK_FILES), sources);
      if (!snippets.length) return { status: 'error' };

      const reply = await this.generate(buildPrompt(question, snippets));
      if (reply.status !== 'ok') return { status: reply.status };
      const raw: unknown = JSON.parse(reply.text);
      const result = validateCheck(raw, snippets);
      this.remember(key, result);
      return { status: 'checked', result };
    } catch (error) {
      this.logger.warn(
        `Gemini check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { status: 'error' };
    }
  }

  /**
   * A plain-words overview written from the engine's repo map ("give me its
   * architecture"): the model sees only the map, so it can only restate it.
   */
  async summarize(
    key: string,
    question: string,
    map: string,
  ): Promise<{ status: CheckStatus; result?: CheckResult }> {
    const hit = this.cached(key);
    if (hit) return { status: 'checked', result: hit };
    if (!this.enabled) return { status: 'off' };
    const slot = this.take();
    if (slot !== 'ok') return { status: slot };
    try {
      const reply = await this.generate(buildSummaryPrompt(question, map));
      if (reply.status !== 'ok') return { status: reply.status };
      const raw = JSON.parse(reply.text) as { summary?: unknown };
      const summary =
        typeof raw.summary === 'string'
          ? raw.summary.trim().slice(0, 1200)
          : '';
      if (!summary) return { status: 'error' };
      const result: CheckResult = { notSure: false, summary, picks: [] };
      this.remember(key, result);
      return { status: 'checked', result };
    } catch (error) {
      this.logger.warn(
        `Gemini summary failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { status: 'error' };
    }
  }

  private remember(key: string, result: CheckResult): void {
    this.cache.set(key, result);
    if (this.cache.size > CACHE_SIZE) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }

  /**
   * One JSON answer from Gemini: the main model first; when it's overloaded
   * (503) or rate-limited (429), the fallback model instead.
   */
  private async generate(
    prompt: string,
  ): Promise<{ status: 'ok'; text: string } | { status: CheckStatus }> {
    let res: Response | null = null;
    let limited = false;
    for (const model of [this.ai.geminiModel, this.ai.fallbackModel]) {
      if (!model) continue;
      try {
        res = await this.callGemini(model, prompt);
        // A model that doesn't take the thinking setting: once more without.
        if (res.status === 400)
          res = await this.callGemini(model, prompt, false);
      } catch (error) {
        // Timed out or the network failed: try the fallback model.
        this.logger.warn(
          `Gemini ${model}: ${error instanceof Error ? error.message : String(error)}, trying fallback`,
        );
        res = null;
        continue;
      }
      if (res.ok) break;
      if (res.status === 429) limited = true;
      if (res.status !== 429 && res.status < 500) break;
      this.logger.warn(`Gemini ${model}: HTTP ${res.status}, trying fallback`);
    }
    if (!res?.ok) {
      if (limited) {
        // Google's own limit (per minute, or the day's quota): pause a minute.
        this.coolUntil = Date.now() + 65_000;
        return { status: 'busy' };
      }
      // Overloaded or too slow (no response at all): ask again in a minute.
      if (!res || res.status >= 500) return { status: 'busy' };
      this.logger.warn(`Gemini failed: HTTP ${res?.status ?? '?'}`);
      return { status: 'error' };
    }
    const body = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return {
      status: 'ok',
      text: text.replace(/^```(?:json)?\s*|\s*```$/g, ''),
    };
  }
}
