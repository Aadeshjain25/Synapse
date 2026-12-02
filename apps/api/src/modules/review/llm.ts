import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface LlmAnswer {
  /** Parsed JSON, or null when the model returned no usable JSON. */
  json: unknown;
  inputTokens: number;
  outputTokens: number;
  cached: boolean;
}

/** The only thing the engine needs from a model. */
export interface LlmClient {
  complete(model: string, prompt: string): Promise<LlmAnswer>;
}

/** The free daily quota is used up: stop, save, resume tomorrow. */
export class QuotaExhaustedError extends Error {}

/** A spending cap said no (paid key, daily cap reached). */
export class BudgetExceededError extends Error {}

export interface GeminiOptions {
  apiKey: string;
  /** Requests per minute across all calls of this client. */
  rpm?: number;
  /** minimal | low | medium | high (Gemini 3); unset = the model's default. */
  thinking?: string;
  timeoutMs?: number;
  /** Called before each billed request; throw BudgetExceededError to stop. */
  beforeCall?: (model: string) => Promise<void> | void;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function parseJsonLoose(text: string): unknown {
  const clean = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  try {
    return JSON.parse(clean);
  } catch {
    // The model sometimes wraps JSON in prose: take the outermost block.
    const start = clean.search(/[[{]/);
    const end = Math.max(clean.lastIndexOf(']'), clean.lastIndexOf('}'));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(clean.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Gemini over REST with a requests-per-minute pacer and retries on 429/5xx.
 * A 429 that names a per-day quota throws QuotaExhaustedError.
 */
export class GeminiClient implements LlmClient {
  private next = 0;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: GeminiOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async pace(): Promise<void> {
    const gap = 60_000 / Math.max(1, this.opts.rpm ?? 15);
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + gap;
    if (at > now) await sleep(at - now);
  }

  /** Unset: the model's own default (what v1 ran with); else a Gemini 3 level. */
  private thinkingConfig(model: string): Record<string, unknown> | undefined {
    if (!this.opts.thinking) return undefined;
    if (/gemini-2\./.test(model))
      return { thinkingBudget: this.opts.thinking === 'minimal' ? 0 : 1024 };
    return { thinkingLevel: this.opts.thinking };
  }

  async complete(model: string, prompt: string): Promise<LlmAnswer> {
    let lastError = '';
    let serverErrors = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      await this.pace();
      await this.opts.beforeCall?.(model);
      let res: Response;
      try {
        res = await this.fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-goog-api-key': this.opts.apiKey,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0,
                responseMimeType: 'application/json',
                ...(this.thinkingConfig(model)
                  ? { thinkingConfig: this.thinkingConfig(model) }
                  : {}),
              },
            }),
            signal: AbortSignal.timeout(this.opts.timeoutMs ?? 120_000),
          },
        );
      } catch (error) {
        lastError = String((error as Error).message ?? error);
        await sleep(5_000 * (attempt + 1));
        continue;
      }
      if (res.status === 429) {
        const body = await res.text();
        if (/per ?day|PerDay|daily/i.test(body))
          throw new QuotaExhaustedError(`Daily quota used up for ${model}`);
        lastError = '429';
        await sleep(15_000 * (attempt + 1));
        continue;
      }
      if (res.status >= 500) {
        // Overloaded model: a few quick tries, then let the caller fall back
        // to another model instead of waiting minutes.
        lastError = String(res.status);
        if (++serverErrors >= 3) break;
        await sleep(4_000 * serverErrors);
        continue;
      }
      if (!res.ok)
        throw new Error(
          `Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`,
        );
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
        };
      };
      const text =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? '')
          .join('') ?? '';
      const u = data.usageMetadata ?? {};
      const answer: LlmAnswer = {
        json: parseJsonLoose(text),
        inputTokens: u.promptTokenCount ?? 0,
        outputTokens:
          (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
        cached: false,
      };
      if (answer.json !== null || attempt >= 2) return answer;
      lastError = 'unparseable JSON';
    }
    throw new Error(`Gemini ${model} failed: ${lastError}`);
  }
}

/**
 * Answers keyed by hash(model + prompt) on disk. The benchmark's flag-off
 * runs repeat most calls of the all-on run verbatim; they cost nothing twice.
 * Cached answers keep their original token counts for the cost report.
 */
export class DiskCachedClient implements LlmClient {
  constructor(
    private readonly inner: LlmClient,
    private readonly dir: string,
  ) {
    mkdirSync(dir, { recursive: true });
  }

  static key(model: string, prompt: string): string {
    return createHash('sha256').update(`${model}\n${prompt}`).digest('hex');
  }

  async complete(model: string, prompt: string): Promise<LlmAnswer> {
    const key = DiskCachedClient.key(model, prompt);
    const file = join(this.dir, key.slice(0, 2), `${key}.json`);
    if (existsSync(file)) {
      const hit = JSON.parse(readFileSync(file, 'utf8')) as LlmAnswer;
      return { ...hit, cached: true };
    }
    const answer = await this.inner.complete(model, prompt);
    if (answer.json !== null) {
      mkdirSync(join(this.dir, key.slice(0, 2)), { recursive: true });
      writeFileSync(file, JSON.stringify({ ...answer, cached: false }));
    }
    return answer;
  }
}
