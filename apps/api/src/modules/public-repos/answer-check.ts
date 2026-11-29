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

// ─── showing the function the answer names ──────────────────────────────

/** A function or method definition from the code graph. */
export interface Definition {
  name: string;
  qualifiedName: string;
  path: string;
  startLine: number;
  endLine: number;
}

/** Longest definition shown whole; longer ones are trimmed or focused. */
const DEFINITION_LINES = 30;
/** Most lines a bug-report focus keeps inside a long function. */
const FOCUS_LINES = 30;

const NOT_NAMES = new Set([
  'if',
  'for',
  'while',
  'switch',
  'return',
  'function',
  'catch',
  'typeof',
  'await',
  'async',
  'new',
  'this',
  'super',
  'import',
  'require',
  'console',
  'JavaScript',
  'TypeScript',
  'GitHub',
]);

/**
 * Functions an answer names: `name()` or `Class.method` in backticks, a
 * call like `name(`, or a camelCase / snake_case word. In order, once each.
 */
export function namedFunctions(text: string): string[] {
  const found: string[] = [];
  const add = (raw: string | undefined) => {
    const name = raw?.replace(/\(\)?$/, '');
    if (!name || name.length < 4 || NOT_NAMES.has(name)) return;
    if (!found.includes(name)) found.push(name);
  };
  for (const m of text.matchAll(
    /`([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\(\))?`/g,
  ))
    add(m[1]);
  // A bare call: not the `refresh` of `AuthService.refresh(`.
  for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g))
    add(m[1]);
  for (const m of text.matchAll(
    /\b([a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+|[a-z]+(?:_[a-z0-9]+)+)\b/g,
  ))
    add(m[1]);
  return found;
}

/**
 * "X is broken / shows Y instead of Z / steps to reproduce": a bug report
 * rather than "where would I add …". Long questions usually are reports.
 */
export function isBugReport(question: string): boolean {
  return (
    question.length > 220 ||
    /\b(bugs?|errors?|fails?|failing|failed|broken|wrong|incorrect|crash(es|ed)?|expected|actual(ly)?|instead of|doesn'?t|does not|isn'?t|not (working|respected|preserved)|regression|reproduce|ignored|lost|missing)\b/i.test(
      question,
    )
  );
}

const REPORT_STOP = new Set(
  [
    'the and that this with from when then than have has had was were are',
    'for not but you your they them their there what which while into onto',
    'about after before because should would could will just only also very',
    'some any each other more most such like using used use does did done',
    'being been here how why where who whom all can its our out get got set',
    'via per bug bugs issue error errors expected actual actually behavior',
    'behaviour instead file files code version steps reproduce happens',
    'happen still even when',
  ]
    .join(' ')
    .split(' '),
);

/** Issue-template sections that say nothing about the code. */
const TEMPLATE_SECTION =
  /^(is there an existing issue|platform|browser|operating system|os|deployment type|version|environment|additional (context|information)|code of conduct)\b/i;

/**
 * A bug report without its template: section headings, checkboxes and the
 * Platform / Browser / OS / Deployment answers are dropped.
 */
export function reportText(report: string): string {
  const kept: string[] = [];
  let skipping = false;
  // GitHub sends issue bodies with \r\n line endings.
  for (const line of report.split(/\r?\n/)) {
    const heading = /^\s*#{1,6}\s*(.*)$/.exec(line);
    if (heading) {
      skipping = TEMPLATE_SECTION.test(heading[1].trim());
      continue;
    }
    if (skipping || /^\s*[-*]\s*\[[ xX]\]/.test(line)) continue;
    kept.push(line);
  }
  return kept.join('\n');
}

/**
 * The report's own words worth finding in code: `text/plain`,
 * `content-type`, `mimeType` (matched case-insensitively), not filler.
 */
export function reportWords(question: string): string[] {
  const words = new Set<string>();
  for (const m of reportText(question).matchAll(
    /[A-Za-z]\w*(?:[/-][A-Za-z]\w*)*/g,
  )) {
    const w = m[0].toLowerCase();
    if (REPORT_STOP.has(w)) continue;
    if (/[/-]/.test(w)) {
      words.add(w);
      // "content-type" is also written contentType / "Content-Type".
      words.add(w.replace(/[/-]/g, ''));
    } else if (w.length >= 4) words.add(w);
  }
  return [...words];
}

/**
 * The lines of a definition to show for a bug report: the whole function
 * when it's short, otherwise the stretch (at most FOCUS_LINES) that covers
 * the most of the report's different words (rare ones in this function
 * weigh more; the earlier stretch wins a tie), trimmed to its matching
 * lines and padded by one. Without a match: its head.
 */
export function focusLines(
  lines: string[],
  def: { startLine: number; endLine: number },
  words: string[],
  /** Window size, and whether to trim it to its matching lines (eval knobs). */
  opts: { size?: number; trim?: boolean } = {},
): { startLine: number; endLine: number } {
  const size = opts.size ?? FOCUS_LINES;
  const trim = opts.trim ?? true;
  const start = def.startLine;
  const end = Math.max(
    start,
    Math.min(def.endLine, lines.length || def.endLine),
  );
  if (end - start + 1 <= DEFINITION_LINES)
    return { startLine: start, endLine: end };
  const head = { startLine: start, endLine: start + DEFINITION_LINES - 1 };
  if (!words.length) return head;
  // Which of the report's words each line contains.
  const found: Set<string>[] = [];
  const linesWith = new Map<string, number>();
  for (let n = start; n <= end; n++) {
    const text = (lines[n - 1] ?? '').toLowerCase();
    const flat = text.replace(/[\s_]/g, '');
    const here = new Set(
      words.filter((w) => text.includes(w) || flat.includes(w)),
    );
    found[n] = here;
    for (const w of here) linesWith.set(w, (linesWith.get(w) ?? 0) + 1);
  }
  // Rare words weigh more; "text/plain" style tokens more than plain words.
  const weight = (w: string) =>
    (/[/-]/.test(w) ? 2 : 1) / (linesWith.get(w) ?? 1);
  // Best window: most (weighted) different words; on a tie, the one with
  // more matching lines, then the earlier one.
  let best = { from: start, total: 0, dense: 0 };
  for (let from = start; from <= end; from++) {
    const covered = new Set<string>();
    let dense = 0;
    for (let n = from; n < from + size && n <= end; n++) {
      if (found[n].size) dense++;
      for (const w of found[n]) covered.add(w);
    }
    let total = 0;
    for (const w of covered) total += weight(w);
    if (
      total > best.total + 1e-9 ||
      (Math.abs(total - best.total) <= 1e-9 && dense > best.dense)
    )
      best = { from, total, dense };
  }
  if (!best.total) return head;
  let firstHit = best.from;
  while (firstHit < end && !found[firstHit].size) firstHit++;
  // Matches start near the top: show from the signature, where defaults
  // and first checks usually are (har.ts: `let contentType = "text/plain"`).
  if (firstHit - start < size / 3) {
    const to = Math.min(end, start + size - 1);
    let last = to;
    if (trim) while (last > start && !found[last].size) last--;
    return { startLine: start, endLine: Math.min(to, last + 1) };
  }
  if (!trim)
    return {
      startLine: best.from,
      endLine: Math.min(end, best.from + size - 1),
    };
  // Trim to the matching lines inside the window, with a line around them.
  const hits: number[] = [];
  for (let n = best.from; n < best.from + size && n <= end; n++)
    if (found[n].size > 0) hits.push(n);
  return {
    startLine: Math.max(start, Math.min(...hits) - 1),
    endLine: Math.min(end, Math.max(...hits) + 1),
  };
}

/**
 * When the answer names a function, show its definition, not the line that
 * calls it: a pick in the same file outside the definition (a call site) is
 * replaced by it, and a definition elsewhere goes first. Bug reports are
 * focused on the lines that match the report's words. Only definitions the
 * code graph found are used, so nothing is invented.
 */
export function preferDefinitions(
  question: string,
  result: CheckResult,
  definitions: Definition[],
  sources: Map<string, string[]>,
): CheckResult {
  if (!definitions.length || result.notSure) return result;
  const names = namedFunctions(
    [result.summary, ...result.picks.map((p) => p.why)].join('\n'),
  );
  const bug = isBugReport(question);
  const words = bug ? reportWords(question) : [];
  const picks = [...result.picks];
  const shown = new Set<string>();
  for (const name of names) {
    const matches = definitions.filter(
      (d) => d.name === name || d.qualifiedName === name,
    );
    // The same name in several files: the one the answer already points at,
    // then the first the engine ranked (definitions come in that order).
    const def =
      matches.find((d) => picks.some((p) => p.path === d.path)) ?? matches[0];
    if (!def || shown.has(`${def.path}:${def.startLine}`)) continue;
    shown.add(`${def.path}:${def.startLine}`);
    const lines = sources.get(def.path) ?? [];
    const range = bug
      ? focusLines(lines, def, words)
      : {
          startLine: def.startLine,
          endLine: Math.min(def.endLine, def.startLine + DEFINITION_LINES - 1),
        };
    const pick: CheckedPick = {
      path: def.path,
      symbol: def.qualifiedName,
      ...range,
      why: '',
    };
    const inside = picks.findIndex(
      (p) =>
        p.path === def.path &&
        p.startLine >= def.startLine &&
        p.endLine <= def.endLine,
    );
    // Already inside it, or a call site in the same file: show the
    // definition there, keeping the reason.
    const same =
      inside >= 0 ? inside : picks.findIndex((p) => p.path === def.path);
    if (same >= 0) {
      picks[same] = { ...pick, why: picks[same].why };
      continue;
    }
    picks.unshift({ ...pick, why: `Defines ${def.qualifiedName}.` });
  }
  // One pick per place, at most 3.
  const seen = new Set<string>();
  const unique = picks.filter((p) => {
    const key = `${p.path}:${p.startLine}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { ...result, picks: unique.slice(0, 3) };
}
