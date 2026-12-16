/**
 * Semantic search: one more ranked list for plan_change's rank fusion.
 *
 * Keyword search (BM25) only finds a file when the task uses the code's own
 * words. Bug reports describe symptoms ("PWA starts to a 404 page"), so the
 * fixed file often shares no word with them. Embeddings compare meaning:
 * each function, class or method is one chunk (the parser's own spans),
 * embedded once; the task is embedded at query time; a file ranks by its
 * best-matching chunk.
 *
 * The list is fused by rank (RRF) with the others, so it can lift a file the
 * other signals missed but can't override what they agree on. Off unless
 * SEMANTIC_SEARCH is set; any embedding failure falls back to no list.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { isTestPath } from '../scans/pipeline/cleanup/paths';
import type { PlanFile, PlanSymbol } from './plan';

export type EmbedKind = 'query' | 'document';

export interface Embedder {
  /** Stored with every vector: vectors of different models don't mix. */
  model: string;
  dims: number;
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
}

/** Long enough for a name, its doc comment and string literals. */
const MAX_CHUNK_CHARS = 1500;
const CHUNK_KINDS = new Set(['FUNCTION', 'METHOD', 'CLASS']);

/** One chunk per function/method/class: where it lives, what it's called, its words. */
export function symbolText(path: string, sym: PlanSymbol): string {
  const parts = [path, `${sym.kind.toLowerCase()} ${sym.qualifiedName}`];
  if (sym.words) parts.push(sym.words);
  return parts.join('\n').slice(0, MAX_CHUNK_CHARS);
}

export function chunks(
  files: PlanFile[],
  symbols: PlanSymbol[],
): { path: string; text: string }[] {
  const pathOf = new Map(files.map((f) => [f.id, f.path]));
  const out: { path: string; text: string }[] = [];
  for (const s of symbols) {
    const path = pathOf.get(s.fileId);
    if (!path || isTestPath(path) || !CHUNK_KINDS.has(s.kind)) continue;
    out.push({ path, text: symbolText(path, s) });
  }
  return out;
}

export function normalize(v: number[]): number[] {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

/** Both normalized: the dot product is the cosine. */
export function cosine(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Files by their best-matching chunk, best first. */
export function vectorRank(
  query: number[],
  items: { path: string; vector: number[] }[],
  limit = 30,
): { path: string; score: number }[] {
  const best = new Map<string, number>();
  for (const it of items) {
    const s = cosine(query, it.vector);
    if (s > (best.get(it.path) ?? -Infinity)) best.set(it.path, s);
  }
  return [...best]
    .map(([path, score]) => ({ path, score }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, limit);
}

export function cacheKey(
  model: string,
  dims: number,
  kind: EmbedKind,
  text: string,
) {
  return createHash('sha256')
    .update(`${model}\0${dims}\0${kind}\0${text}`)
    .digest('hex');
}

/**
 * Content-addressed vectors on disk (JSON lines): unchanged chunks are never
 * embedded twice, across commits, runs and repos. Vectors are float32,
 * base64.
 */
export class EmbeddingCache {
  private readonly map = new Map<string, number[]>();
  constructor(private readonly file: string) {
    if (!existsSync(file)) return;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const { k, v } = JSON.parse(line) as { k: string; v: string };
        const buf = Buffer.from(v, 'base64');
        this.map.set(
          k,
          Array.from(
            new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4),
          ),
        );
      } catch {
        // A line cut off by a stopped run: skip it.
      }
    }
  }
  get size() {
    return this.map.size;
  }
  get(k: string) {
    return this.map.get(k);
  }
  set(k: string, v: number[]) {
    this.map.set(k, v);
    mkdirSync(dirname(this.file), { recursive: true });
    const v64 = Buffer.from(new Float32Array(v).buffer).toString('base64');
    appendFileSync(this.file, `${JSON.stringify({ k, v: v64 })}\n`);
  }
}

export interface EmbedStats {
  cached: number;
  embedded: number;
}

/** Embeds what the cache doesn't have yet; returns normalized vectors in order. */
export async function embedAll(
  embedder: Embedder,
  cache: EmbeddingCache | null,
  texts: string[],
  kind: EmbedKind,
  stats: EmbedStats = { cached: 0, embedded: 0 },
): Promise<number[][]> {
  const keys = texts.map((t) =>
    cacheKey(embedder.model, embedder.dims, kind, t),
  );
  const out: (number[] | undefined)[] = keys.map((k) => cache?.get(k));
  const missing = [...new Set(keys.filter((_, i) => !out[i]))];
  stats.cached += texts.length - out.filter((v) => !v).length;
  if (missing.length) {
    const textOf = new Map(keys.map((k, i) => [k, texts[i]]));
    const vectors = await embedder.embed(
      missing.map((k) => textOf.get(k) as string),
      kind,
    );
    const got = new Map<string, number[]>();
    missing.forEach((k, i) => {
      const v = normalize(vectors[i]);
      got.set(k, v);
      cache?.set(k, v);
    });
    stats.embedded += missing.length;
    keys.forEach((k, i) => (out[i] ??= got.get(k)));
  }
  return out as number[][];
}

/** The semantic ranked list for one task over one snapshot of the code. */
export async function semanticList(
  embedder: Embedder,
  cache: EmbeddingCache | null,
  task: string,
  files: PlanFile[],
  symbols: PlanSymbol[],
  stats?: EmbedStats,
  limit = 30,
): Promise<string[]> {
  const items = chunks(files, symbols);
  if (!items.length) return [];
  const docs = await embedAll(
    embedder,
    cache,
    items.map((c) => c.text),
    'document',
    stats,
  );
  const [q] = await embedAll(embedder, cache, [task.slice(0, 3000)], 'query');
  return vectorRank(
    q,
    items.map((c, i) => ({ path: c.path, vector: docs[i] })),
    limit,
  ).map((r) => r.path);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Gemini embeddings (batchEmbedContents, 100 texts a request). Paced per text to
 * stay under the free tier's requests per minute; 429/5xx are retried with
 * backoff. Free-tier requests may be used by Google to improve its models:
 * public code only.
 */
export function geminiEmbedder(opts: {
  apiKey: string;
  model?: string;
  dims?: number;
  requestsPerMinute?: number;
  log?: (line: string) => void;
}): Embedder {
  const model = opts.model ?? 'gemini-embedding-001';
  const dims = opts.dims ?? 768;
  // The free tier counts every text as one request (~100 a minute).
  const perText = 60_000 / (opts.requestsPerMinute ?? 90);
  let next = 0;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`;
  return {
    model,
    dims,
    async embed(texts, kind) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 100) {
        const batch = texts.slice(i, i + 100);
        for (let attempt = 0; ; attempt++) {
          const wait = next - Date.now();
          if (wait > 0) await sleep(wait);
          next = Date.now() + perText * batch.length;
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-goog-api-key': opts.apiKey,
            },
            body: JSON.stringify({
              requests: batch.map((text) => ({
                model: `models/${model}`,
                content: { parts: [{ text }] },
                taskType:
                  kind === 'query'
                    ? 'CODE_RETRIEVAL_QUERY'
                    : 'RETRIEVAL_DOCUMENT',
                outputDimensionality: dims,
              })),
            }),
          });
          if (res.ok) {
            const body = (await res.json()) as {
              embeddings: { values: number[] }[];
            };
            out.push(...body.embeddings.map((e) => e.values));
            break;
          }
          if ((res.status === 429 || res.status >= 500) && attempt < 6) {
            const backoff = 2000 * 2 ** attempt;
            opts.log?.(
              `embeddings ${res.status}, retrying in ${backoff / 1000}s`,
            );
            await sleep(backoff);
            continue;
          }
          // Never echo the request (it carries the key in a header only).
          throw new Error(`Gemini embeddings failed: HTTP ${res.status}`);
        }
        if (texts.length > 100)
          opts.log?.(
            `  embedded ${Math.min(i + 100, texts.length)}/${texts.length}`,
          );
      }
      return out;
    },
  };
}

/**
 * A local open-source model (transformers.js, ONNX on CPU): no API key, no
 * rate limit, no cost, and code never leaves the machine, so it suits
 * private repos too. Default: Jina's code embeddings (English + 30
 * programming languages, 768 dims, mean pooling).
 */
/** A variable, so builds don't need the (dev-only, heavy) package. */
const TRANSFORMERS = '@huggingface/transformers';

export function localEmbedder(
  opts: {
    model?: string;
    batchSize?: number;
    log?: (line: string) => void;
  } = {},
): Embedder {
  const model = opts.model ?? 'jinaai/jina-embeddings-v2-base-code';
  const batchSize = opts.batchSize ?? 32;
  type Extractor = (
    texts: string[],
    o: { pooling: 'mean'; normalize: boolean },
  ) => Promise<{ tolist(): number[][] }>;
  let extractor: Promise<Extractor> | null = null;
  const load = () =>
    (extractor ??= (async () => {
      // Loaded only when semantic search is on (an optional, heavy dependency).
      const { pipeline } = (await import(TRANSFORMERS)) as unknown as {
        pipeline: (
          task: string,
          model: string,
          o: object,
        ) => Promise<Extractor>;
      };
      opts.log?.(`loading ${model} (first run downloads it once)`);
      return pipeline('feature-extraction', model, { dtype: 'q8' });
    })());
  return {
    model,
    dims: 768,
    async embed(texts) {
      const run = await load();
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += batchSize) {
        const res = await run(texts.slice(i, i + batchSize), {
          pooling: 'mean',
          normalize: true,
        });
        out.push(...res.tolist());
        if (texts.length > 200 && (i / batchSize) % 10 === 0)
          opts.log?.(
            `  embedded ${Math.min(i + batchSize, texts.length)}/${texts.length}`,
          );
      }
      return out;
    },
  };
}
