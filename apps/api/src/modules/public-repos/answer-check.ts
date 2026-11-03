import { isDemoPath, isTestPath } from '../scans/pipeline/cleanup/paths';

/**
 * Checking an engine answer with an AI model, without letting it invent
 * anything: the model only sees real code snippets the engine found, and
 * every file and line it names is checked against them before it's shown.
 */

export interface Candidate {
  path: string;
  symbols: { name: string; startLine: number; endLine: number }[];
}

export interface Snippet {
  id: number;
  path: string;
  symbol: string | null;
  startLine: number;
  endLine: number;
  /** Total lines in the file, to bound what the model may cite. */
  fileLines: number;
  code: string;
}

export interface CheckedPick {
  path: string;
  symbol: string | null;
  startLine: number;
  endLine: number;
  why: string;
}

export interface CheckResult {
  notSure: boolean;
  summary: string;
  picks: CheckedPick[];
}

/** "confidence: high" from the engine's edit map header. */
export function engineConfidence(markdown: string): 'high' | 'medium' | 'low' {
  const m = /confidence: (high|medium|low)/.exec(markdown);
  return (m?.[1] as 'high' | 'medium' | 'low' | undefined) ?? 'low';
}

/** Files and their symbols, in rank order, from plan_change's edit map. */
export function parseCandidates(markdown: string): Candidate[] {
  const out: Candidate[] = [];
  let inWhere = false;
  for (const raw of markdown.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('## ')) {
      inWhere = /^## Where to change/.test(line);
      continue;
    }
    if (!inWhere) continue;
    const file = /^\d+\.\s+(\S+)/.exec(line);
    if (file?.[1]) {
      out.push({ path: file[1], symbols: [] });
      continue;
    }
    const sym = /^- (.+?) L(\d+)(?:[–-](\d+))?$/.exec(line);
    const current = out[out.length - 1];
    if (sym?.[1] && current) {
      const start = Number(sym[2]);
      current.symbols.push({
        name: sym[1],
        startLine: start,
        endLine: Number(sym[3] ?? start),
      });
    }
  }
  return out;
}

/** Longest stretch of one symbol shown to the model. */
const SNIPPET_LINES = 60;
/** Lines shown from a file the engine named without a symbol. */
const FILE_HEAD_LINES = 40;
/** Total characters of code sent (keeps prompts small and quick). */
const MAX_CHARS = 16_000;

/** Numbered code snippets for the candidates, within a size budget. */
export function buildSnippets(
  candidates: Candidate[],
  sources: Map<string, string[]>,
): Snippet[] {
  const out: Snippet[] = [];
  let chars = 0;
  const push = (
    path: string,
    symbol: string | null,
    from: number,
    to: number,
    lines: string[],
  ) => {
    const start = Math.max(1, from);
    const end = Math.min(lines.length, to);
    if (end < start) return;
    const code = lines
      .slice(start - 1, end)
      .map((text, i) => `${start + i}| ${text}`)
      .join('\n');
    if (chars + code.length > MAX_CHARS) return;
    chars += code.length;
    out.push({
      id: out.length + 1,
      path,
      symbol,
      startLine: start,
      endLine: end,
      fileLines: lines.length,
      code,
    });
  };
  for (const c of candidates) {
    const lines = sources.get(c.path);
    if (!lines?.length) continue;
    if (!c.symbols.length) push(c.path, null, 1, FILE_HEAD_LINES, lines);
    for (const s of c.symbols.slice(0, 3))
      push(
        c.path,
        s.name,
        s.startLine - 2,
        Math.min(s.endLine, s.startLine + SNIPPET_LINES - 1),
        lines,
      );
  }
  return out;
}

export function buildPrompt(question: string, snippets: Snippet[]): string {
  return [
    'You check answers about a code repository. A developer asked:',
    `"${question}"`,
    '',
    'Below are the only code snippets you may use, found by a code-graph search. Each line starts with its line number.',
    'Pick the snippets that directly answer the question: where that thing is implemented, or where the change would go.',
    'Rules:',
    '- Use ONLY these snippets. Never mention files, functions or lines that are not shown.',
    '- Prefer the most specific place (the function or route itself) over types, tests or unrelated helpers.',
    "- Snippets marked [example app] or [test] show how the project is USED. Prefer the project's own code; pick an example only when the question is about examples or nothing else answers it, and then say it is an example.",
    '- If none of the snippets answers the question, set "notSure" to true and return no picks.',
    '- At most 3 picks, best first. Line numbers must be within the snippet shown.',
    '',
    'Reply with JSON only:',
    '{"notSure": boolean, "summary": "one or two plain sentences answering the question", "picks": [{"snippet": number, "startLine": number, "endLine": number, "why": "short reason"}]}',
    '',
    ...snippets.map(
      (s) =>
        `### Snippet ${s.id}: ${s.path}${s.symbol ? ` (${s.symbol})` : ''}${isDemoPath(s.path) ? ' [example app]' : isTestPath(s.path) ? ' [test]' : ''}\n${s.code}`,
    ),
  ].join('\n');
}

/**
 * The model's reply, keeping only what is real: picks must point at a snippet
 * shown and lines inside it. Anything else is dropped; with nothing left the
 * answer counts as "not sure".
 */
export function validateCheck(raw: unknown, snippets: Snippet[]): CheckResult {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const byId = new Map(snippets.map((s) => [s.id, s]));
  const picks: CheckedPick[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(obj.picks) ? obj.picks.slice(0, 3) : []) {
    const pick = (p ?? {}) as Record<string, unknown>;
    const snippet = byId.get(Number(pick.snippet));
    if (!snippet) continue;
    let start = Math.round(Number(pick.startLine));
    let end = Math.round(Number(pick.endLine));
    if (!Number.isFinite(start)) start = snippet.startLine;
    if (!Number.isFinite(end) || end < start) end = start;
    // Lines outside the snippet: fall back to the snippet's own range.
    if (start < snippet.startLine || end > snippet.endLine) {
      start = snippet.startLine;
      end = snippet.endLine;
    }
    const key = `${snippet.path}:${start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picks.push({
      path: snippet.path,
      symbol: snippet.symbol,
      startLine: start,
      endLine: end,
      why: typeof pick.why === 'string' ? pick.why.slice(0, 200) : '',
    });
  }
  const summary =
    typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 400) : '';
  const notSure = obj.notSure === true || picks.length === 0;
  return { notSure, summary: notSure && !picks.length ? '' : summary, picks };
}

/** Lowercased, single-spaced question: the cache key's question part. */
export const normalizeQuestion = (q: string) =>
  q
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[?.!]+$/, '');

/**
 * Questions about the whole repository ("give me its architecture", "how is
 * it structured", "what does this project do"): answered from the repo map,
 * not by looking for one place to change.
 */
export function isOverviewQuestion(q: string): boolean {
  return /\b(architecture|overview|structure[sd]?|organi[sz]ed|organi[sz]ation|high[- ]level|big picture|tour|walk me through|explain (the |this )?(repo|repository|codebase|project|code)|what does (this|the|it) (repo|repository|project|codebase|app)?\s*do|how does (this|the) (repo|repository|project|codebase|app) work|tech stack|summar(y|i[sz]e))\b/i.test(
    q,
  );
}

export function buildSummaryPrompt(question: string, map: string): string {
  return [
    'A developer new to this repository asked:',
    `"${question}"`,
    '',
    'Answer from the code map below ONLY: it lists the main areas, entry points, routes, most used code, tests and stack.',
    'Write 4 to 7 short plain sentences: what the project is, how it is laid out, where things start, and what to read first.',
    'Use the exact folder and file names from the map. Never add files, numbers or facts the map does not state.',
    '',
    'Reply with JSON only: {"summary": "..."}',
    '',
    map,
  ].join('\n');
}

/** "How does X work?": explain a call path the code graph traced, in steps. */
export function buildFlowPrompt(question: string, flow: string): string {
  return [
    'A developer asked about this codebase:',
    `"${question}"`,
    '',
    'Below is the call path Synapse traced through the code graph (who calls whom, in order), with the code of each step.',
    'Explain the flow in 4 to 8 short numbered steps, in plain words, in the order it runs.',
    'Name each function and file exactly as written below. Only state what the code shows; never invent steps, files or behaviour.',
    'If the traced path does not answer the question, say so in one sentence instead.',
    '',
    'Reply with JSON only: {"summary": "1. ... 2. ..."}',
    '',
    flow,
  ].join('\n');
}
