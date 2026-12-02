import type { FileReviewInput } from './context';

/** `@synapse` (case-insensitive, as a word) anywhere in a comment. */
export const MENTION = /(^|[^\w@/.-])@synapse\b/i;

export const mentionsSynapse = (body: string | null | undefined) =>
  !!body && MENTION.test(body);

/** The question without the mention and quoted replies. */
export function questionOf(body: string): string {
  return body
    .split('\n')
    .filter((l) => !l.startsWith('>'))
    .join('\n')
    .replace(new RegExp(MENTION.source, 'gi'), '$1')
    .trim()
    .slice(0, 2000);
}

/**
 * Files the question is about: the review thread's file first, then paths
 * or file names the question mentions, then the most-changed files.
 */
export function pickFiles(
  question: string,
  changed: { filename: string; changes: number }[],
  threadPath: string | null,
  max = 3,
): string[] {
  const picked: string[] = [];
  const add = (p: string) => {
    if (!picked.includes(p) && picked.length < max) picked.push(p);
  };
  if (threadPath) add(threadPath);
  const q = question.toLowerCase();
  for (const f of changed) {
    const name = f.filename
      .slice(f.filename.lastIndexOf('/') + 1)
      .toLowerCase();
    if (
      q.includes(f.filename.toLowerCase()) ||
      (name.length > 3 && q.includes(name))
    )
      add(f.filename);
  }
  for (const f of [...changed].sort((a, b) => b.changes - a.changes))
    add(f.filename);
  return picked;
}

export function chatPrompt(input: {
  title: string;
  body?: string | null;
  question: string;
  thread?: {
    path: string;
    line: number | null;
    diffHunk?: string | null;
  } | null;
  files: FileReviewInput[];
  charBudget?: number;
}): string {
  const budget = input.charBudget ?? 120_000;
  let used = 0;
  const parts: string[] = [];
  for (const f of input.files) {
    const part = `## ${f.path}\nDiff (new-file line numbers):\n${f.diffView}\n${f.context ? `### Context\n${f.context}\n` : ''}`;
    const room = budget - used;
    if (room < 500) break;
    parts.push(part.slice(0, room));
    used += Math.min(part.length, room);
  }
  return `You are Synapse, a code reviewer answering a question in a pull request thread. Answer from the code shown; say so plainly when the code shown doesn't answer it. Be brief and specific (file:line references, short code snippets in markdown). Do not invent APIs or files.

PR title: ${input.title}
${input.body ? `PR description: ${input.body.replace(/\s+/g, ' ').slice(0, 800)}\n` : ''}${input.thread ? `The question is on ${input.thread.path}${input.thread.line ? `:${input.thread.line}` : ''}${input.thread.diffHunk ? `:\n${input.thread.diffHunk.slice(-1500)}` : ''}\n` : ''}
${parts.join('\n')}

Question: ${input.question}

Respond with ONLY a JSON object: {"answer": "markdown answer"}`;
}

/** The model's answer, or null. */
export function answerOf(json: unknown): string | null {
  const a = (json as { answer?: unknown } | null)?.answer;
  if (typeof a !== 'string' || !a.trim()) return null;
  // Never echo the mention back: it would summon ourselves.
  return a
    .replace(new RegExp(MENTION.source, 'gi'), '$1Synapse')
    .trim()
    .slice(0, 6000);
}
