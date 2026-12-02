import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DiskCachedClient,
  GeminiClient,
  parseJsonLoose,
  QuotaExhaustedError,
} from './llm';
import { CostMeter, priceOf } from './pricing';
import { FakeLlm } from './testing';

const ok = (text: string) =>
  new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      usageMetadata: {
        promptTokenCount: 100,
        candidatesTokenCount: 10,
        thoughtsTokenCount: 5,
      },
    }),
    { status: 200 },
  );

/** The JSON body of the first request a mocked fetch received. */
const sent = (f: jest.Mock) => {
  const [, init] = f.mock.calls[0] as [string, RequestInit];
  return JSON.parse(init.body as string) as {
    generationConfig: { thinkingConfig?: unknown };
  };
};

describe('GeminiClient', () => {
  it('parses JSON and counts thinking as output', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok('[{"a":1}]'));
    const client = new GeminiClient({ apiKey: 'k', rpm: 6000, fetchImpl });
    const a = await client.complete('gemini-3.5-flash-lite', 'hi');
    expect(a).toMatchObject({
      json: [{ a: 1 }],
      inputTokens: 100,
      outputTokens: 15,
    });
    expect(sent(fetchImpl).generationConfig.thinkingConfig).toBeUndefined();
  });

  it('sends a thinking level only when asked', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok('[]'));
    await new GeminiClient({
      apiKey: 'k',
      rpm: 6000,
      fetchImpl,
      thinking: 'low',
    }).complete('gemini-3.5-flash-lite', 'x');
    expect(sent(fetchImpl).generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'low',
    });
  });

  it('stops on a daily quota 429', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        new Response('quota PerDay exceeded', { status: 429 }),
      );
    const client = new GeminiClient({ apiKey: 'k', rpm: 6000, fetchImpl });
    await expect(client.complete('m', 'x')).rejects.toBeInstanceOf(
      QuotaExhaustedError,
    );
  });

  it('runs the budget hook before each call', async () => {
    const beforeCall = jest.fn(() => {
      throw new Error('cap');
    });
    const client = new GeminiClient({
      apiKey: 'k',
      rpm: 6000,
      fetchImpl: jest.fn(),
      beforeCall,
    });
    await expect(client.complete('m', 'x')).rejects.toThrow('cap');
  });
});

describe('DiskCachedClient', () => {
  it('answers a repeated prompt from disk, keeping its token counts', async () => {
    const inner = new FakeLlm(() => ['x']);
    const client = new DiskCachedClient(
      inner,
      mkdtempSync(join(tmpdir(), 'llm-')),
    );
    await client.complete('m', 'p');
    const again = await client.complete('m', 'p');
    expect(inner.calls).toHaveLength(1);
    expect(again).toMatchObject({
      json: ['x'],
      cached: true,
      inputTokens: 1000,
    });
  });
});

describe('parseJsonLoose / pricing', () => {
  it('reads fenced or wrapped JSON', () => {
    expect(parseJsonLoose('```json\n[1]\n```')).toEqual([1]);
    expect(parseJsonLoose('Here: {"keep": []} done')).toEqual({ keep: [] });
    expect(parseJsonLoose('nope')).toBeNull();
  });

  it('prices calls in INR, with env overrides', () => {
    expect(priceOf('gemini-3.1-flash-lite')).toEqual([0.25, 1.5]);
    expect(
      priceOf('gemini-3.5-flash', { REVIEW_PRICE_GEMINI_3_5_FLASH: '1,2' }),
    ).toEqual([1, 2]);
    const meter = new CostMeter({ REVIEW_USD_INR: '100' });
    meter.add('gemini-3.1-flash-lite', 1_000_000, 0);
    expect(meter.summary().inr).toBeCloseTo(25);
  });
});
