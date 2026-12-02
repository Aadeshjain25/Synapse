/* eslint-disable @typescript-eslint/require-await -- in-memory fakes of async interfaces */
import type { LlmAnswer, LlmClient } from './llm';
import type { CommitNote, ReviewSource, SearchHit } from './source';

/** In-memory ReviewSource for tests: files at base and head, grep, blame. */
export class MemorySource implements ReviewSource {
  constructor(
    private readonly oldFiles: Record<string, string>,
    private readonly newFiles: Record<string, string>,
    private readonly blames: Record<string, Record<number, CommitNote>> = {},
    private readonly logs: Record<string, CommitNote[]> = {},
  ) {}

  async readOld(path: string) {
    return this.oldFiles[path] ?? null;
  }
  async readNew(path: string) {
    return this.newFiles[path] ?? null;
  }
  async listFiles() {
    return Object.keys(this.newFiles);
  }
  async search(word: string, limit: number): Promise<SearchHit[]> {
    const hits: SearchHit[] = [];
    const re = new RegExp(`\\b${word}\\b`);
    for (const [path, text] of Object.entries(this.newFiles))
      text.split('\n').forEach((l, i) => {
        if (re.test(l) && hits.length < limit)
          hits.push({ path, line: i + 1, text: l });
      });
    return hits;
  }
  async blame(path: string, lines: number[]) {
    const m = new Map<number, CommitNote>();
    for (const l of lines) {
      const n = this.blames[path]?.[l];
      if (n) m.set(l, n);
    }
    return m;
  }
  async history(path: string) {
    return this.logs[path] ?? [];
  }
}

/** Answers by matching the prompt; records every call. */
export class FakeLlm implements LlmClient {
  calls: { model: string; prompt: string }[] = [];
  constructor(
    private readonly answer: (prompt: string, model: string) => unknown,
  ) {}
  async complete(model: string, prompt: string): Promise<LlmAnswer> {
    this.calls.push({ model, prompt });
    return {
      json: this.answer(prompt, model),
      inputTokens: 1000,
      outputTokens: 100,
      cached: false,
    };
  }
}

/** A unified diff for one file from old and new text (whole-file hunk). */
export function wholeFileDiff(
  path: string,
  oldText: string | null,
  newText: string,
): string {
  const o = oldText === null ? [] : oldText.split('\n');
  const n = newText.split('\n');
  // Common prefix/suffix, one hunk in the middle with 3 lines of context.
  let pre = 0;
  while (pre < o.length && pre < n.length && o[pre] === n[pre]) pre++;
  let suf = 0;
  while (
    suf < o.length - pre &&
    suf < n.length - pre &&
    o[o.length - 1 - suf] === n[n.length - 1 - suf]
  )
    suf++;
  const ctx = 3;
  const start = Math.max(0, pre - ctx);
  const oldEnd = Math.min(o.length, o.length - suf + ctx);
  const newEnd = Math.min(n.length, n.length - suf + ctx);
  const body: string[] = [];
  for (let i = start; i < pre; i++) body.push(` ${o[i]}`);
  for (let i = pre; i < o.length - suf; i++) body.push(`-${o[i]}`);
  for (let i = pre; i < n.length - suf; i++) body.push(`+${n[i]}`);
  for (let i = o.length - suf; i < oldEnd; i++) body.push(` ${o[i]}`);
  return [
    `diff --git a/${path} b/${path}`,
    `--- ${oldText === null ? '/dev/null' : `a/${path}`}`,
    `+++ b/${path}`,
    `@@ -${o.length ? start + 1 : 0},${oldEnd - start} +${start + 1},${newEnd - start} @@`,
    ...body,
  ].join('\n');
}
