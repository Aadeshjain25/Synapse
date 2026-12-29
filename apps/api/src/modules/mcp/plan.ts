import { areaOf } from '../pr-bot/pr-analysis';
import {
  isDemoPath,
  isTestPath,
  isTypesPath,
} from '../scans/pipeline/cleanup/paths';

/**
 * Deterministic planning for `plan_change`: which files and functions a task
 * most likely touches, what to reuse, what not to break and how to split the
 * work. Pure functions over the code graph; the agent's own model does the
 * reasoning, Synapse supplies the facts.
 */

const STOPWORDS = new Set(
  `a an and are as at be by can could do does for from get got has have how i
  in into is it its let make me my need new not of on or our please should so
  some that the their them then there these this to up use using want we when
  where which while will with would you your add adds added adding change
  changes changing create update updates updated fix fixes fixed implement
  support allow allows also only just any all every each more less instead
  file files code function functions feature keep small same way other others
  similar existing like consistent minimal simple place places everywhere
  use uses used they them it's its than took long longer`
    .split(/\s+/)
    .filter(Boolean),
);

/** A word set in tokenize()'s word forms. */
function stemmed(words: string[]): Set<string> {
  return new Set(words.map((w) => stem(w)));
}

/** Short words that still carry meaning in code ("PR bot", "db"). */
const SHORT_WORDS = new Set(['pr', 'db', 'ui', 'ip', 'ci', 'id']);

/** "refreshTokens in AuthService" → ["refresh", "token", "auth", "service"] */
export function tokenize(text: string): string[] {
  const words = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    // "HTTPServer" → "HTTP Server", but "OAuth" stays one word.
    .replace(/([A-Z]{2,})([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => (w.length >= 3 || SHORT_WORDS.has(w)) && !STOPWORDS.has(w))
    .map(stem);
  return [...new Set(words)];
}

/**
 * Task keywords the quoted code doesn't already cover, in task order. For
 * "add rate limiting to the refresh token endpoint" with the refresh handler
 * quoted, that's ["rate", "limit", "endpoint"]: what to find a pattern for.
 */
export function uncoveredWords(
  keywords: string[],
  covered: Set<string>,
): string[] {
  return keywords.filter((k) => !covered.has(k));
}

function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss'))
    w = w.slice(0, -1);
  // "remove", "removed", "removing" → "remov": every form meets in one word.
  if (w.length > 4 && w.endsWith('e') && !w.endsWith('ee')) w = w.slice(0, -1);
  return w;
}

export interface PlanFile {
  id: string;
  path: string;
}

export interface PlanSymbol {
  id: string;
  fileId: string;
  name: string;
  qualifiedName: string;
  kind: string;
  startLine: number;
  endLine: number;
  exported: boolean;
  /** Distinct symbols that use it. */
  usedBy: number;
  /** Words from its comments and string literals (scan), for search. */
  words?: string | null;
}

export interface PlanDecision {
  /** The "decision" is just the PR's title (no real reasoning recorded). */
  fromTitle?: boolean;
  summary: string;
  rationale: string | null;
  confirmed: boolean;
  pullRequest: number | null;
  path: string;
  startLine: number | null;
  endLine: number | null;
}

export interface PlanInput {
  task: string;
  hints: string[];
  files: PlanFile[];
  symbols: PlanSymbol[];
  decisions: PlanDecision[];
  /** path → files that import it */
  importers: Map<string, string[]>;
  /** path → unused symbol names (dead-code findings) */
  deadCode: Map<string, string[]>;
  /** Real names the agent says the task is about (from the vocabulary). */
  targets?: string[];
  /** The codebase's own words for the task, from the agent ("throttle"). */
  terms?: string[];
  /** Past merged changes (PR title + files it touched), newest first. */
  history?: { title: string; paths: string[] }[];
  limit?: number;
  /**
   * Files ranked by meaning (embeddings, see semantic.ts), best first. One
   * more list for rank fusion; absent when semantic search is off.
   */
  semantic?: string[];
  /** How much the semantic list counts in fusion (1 = like the others). */
  semanticWeight?: number;
  /**
   * Use the semantic list only when keywords are unsure: when the best
   * file matches fewer than this many of the task's words. Unset: always.
   */
  semanticGate?: number;
  /** path → files whose code calls into it (from the code graph). */
  fileCallers?: Map<string, string[]>;
  /**
   * Weight of the "callers" list: files that call into the two best
   * matches (the bug is often in the caller). 0 or unset: off.
   */
  callersWeight?: number;
  /** Eval only: return the ranked lists before fusion. */
  debug?: boolean;
}

export interface PlannedFile {
  path: string;
  /** Where the task enters the code (the endpoint, route or page). */
  entry?: boolean;
  score: number;
  matched: string[];
  symbols: PlanSymbol[];
  decisions: PlanDecision[];
  dependents: number;
  /** How many of the task's own words the file matches. */
  coverage: number;
  /** The file is named for the task ("freshness" → freshness.ts). */
  namedFor?: boolean;
  deadCode: string[];
}

export interface Plan {
  keywords: string[];
  /** Ids of symbols the task names exactly (show every caller). */
  named: string[];
  /**
   * How sure the file list is: high = the task names the code or the top
   * file matches several of its distinctive words; low = weak matches only.
   */
  confidence: 'high' | 'medium' | 'low';
  files: PlannedFile[];
  reuse: (PlanSymbol & { path: string })[];
  guardrails: string[];
  tests: string[];
  steps: { title: string; files: string[] }[];
  /** Eval only (input.debug): the ranked lists that were fused. */
  lists?: {
    structural: string[];
    text: string[];
    past: string[];
    related: string[];
    features: Record<string, number[]>;
  };
}

const REUSABLE_KINDS = new Set(['FUNCTION', 'METHOD', 'CLASS']);

function matches(tokens: string[], keywords: Set<string>): string[] {
  return tokens.filter((t) => keywords.has(t));
}

const LAYERS: { title: string; test: RegExp }[] = [
  {
    title: 'Data and types',
    test: /(prisma|migrations?|schema|entities?|models?|dto|types?)(\/|\.|$)/i,
  },
  {
    title: 'Core logic',
    test: /(service|lib|utils?|core|domain|helpers?|hooks?)(\/|\.|$)/i,
  },
  {
    title: 'API and routes',
    test: /(controller|routes?|api|handlers?|resolvers?|webhooks?)(\/|\.|$)/i,
  },
  {
    title: 'UI',
    test: /(components?|pages?|app\/|views?|screens?)(\/|\.|$)|\.tsx$/i,
  },
];

/** Words people use for a task → words that appear in code for it. */
const SYNONYMS_RAW: Record<string, string[]> = {
  endpoint: ['controller', 'route', 'handler'],
  rate: ['throttle', 'throttler'],
  limit: ['throttle', 'throttler', 'quota'],
  route: ['controller', 'router', 'handler'],
  page: ['page', 'component', 'view', 'screen'],
  screen: ['page', 'component', 'view'],
  button: ['component'],
  form: ['component', 'dto', 'schema'],
  table: ['schema', 'model', 'prisma', 'migration', 'entity'],
  database: ['schema', 'model', 'prisma', 'migration', 'repository'],
  login: ['auth', 'session', 'signin'],
  signup: ['auth', 'register'],
  email: ['mail', 'mailer', 'notification'],
  job: ['queue', 'worker', 'cron'],
  test: ['spec'],
  configurable: ['config'],
  configuration: ['config', 'environment', 'setting'],
  config: ['environment', 'setting'],
  configure: ['config'],
  setting: ['config'],
  env: ['config'],
  environment: ['config'],
  lifetime: ['ttl', 'expiry', 'expire'],
  pr: ['pull'],
  // Code spells these differently from how people ask about them.
  '404': ['four', 'notfound'],
  context: ['ctx'],
  regex: ['reg', 'exp', 'regexp'],
  chain: ['compose'],
  chained: ['compose'],
  decorator: ['decorate'],
  parse: ['parser'],
  parsed: ['parser', 'parse'],
  parser: ['parse'],
  validate: ['validation', 'validator'],
  validated: ['validation', 'validator', 'validate'],
  validation: ['validate', 'validator'],
  request: ['req'],
  generate: ['gen'],
  generated: ['gen'],
  sent: ['sse'],
  query: ['url'],
};

/**
 * The table in the same word forms tokenize() produces ("route" → "rout").
 * A Map, not an object: a task saying "constructor" or "toString" must not
 * look up Object.prototype (that crashed plan_change).
 */
const SYNONYMS = new Map<string, string[]>(
  Object.entries(SYNONYMS_RAW).map(([k, v]) => [stem(k), v.map(stem)]),
);

/** Task words that mean "this is a setting" (read from config / env). */
const SETTING_WORDS = stemmed([
  'config',
  'configurable',
  'configure',
  'configuration',
  'setting',
  'env',
  'environment',
]);

/** "OAUTH_ACCESS_TTL_SECONDS" style names in a task: environment variables. */
const ENV_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;

/**
 * A question or a plan rather than a code change ("Plan how to…", "Explain
 * …", "don't write code"): the full brief replaces reading files there.
 */
export function isPlanningTask(task: string): boolean {
  return (
    /^\s*(plan|explain|describe|how|why|what|where|which|who|review|design|outline|summari[sz]e|walk me through)\b/i.test(
      task,
    ) ||
    /\b(don'?t|do not) (write|edit|change|modify) (any )?code\b/i.test(task)
  );
}

/** Whether the task is about a setting (an env var, something configurable). */
export function isSettingTask(task: string): boolean {
  return (
    ENV_NAME.test(task) || tokenize(task).some((w) => SETTING_WORDS.has(w))
  );
}

/**
 * The words that say what to change. Drops the "and add a unit test for it"
 * part: tests have their own section, and "test" would pull in test helpers.
 */
export function taskWords(task: string): string[] {
  return tokenize(
    task
      // "rate limiting" lives in a throttle or a middleware when the code
      // doesn't say rate limit itself.
      .replace(/\brate[\s-]?limit\w*/gi, '$& throttle middleware')
      .replace(
        /\b(?:and\s+)?(?:add|write|include|with)\s+(?:an?\s+|some\s+)?(?:unit\s+|e2e\s+|integration\s+)?tests?(?:\s+for\s+(?:it|this|that))?/gi,
        ' ',
      ),
  );
}

function confidenceOf(
  files: PlannedFile[],
  named: boolean,
): 'high' | 'medium' | 'low' {
  const top = files[0];
  if (!top) return 'low';
  const past = top.matched.includes('similar past changes');
  if (named || top.coverage >= 2 || (past && top.coverage >= 1)) return 'high';
  return top.coverage === 1 || past ? 'medium' : 'low';
}

/** Conventional-commit prefix: "feat(mcp): x" → "x". */
const stripPrefix = (title: string) =>
  title.replace(/^\w+(\([^)]*\))?!?:\s*/, '');

/**
 * path → how strongly past changes with titles like this task touched it.
 * A change counts when its title shares distinctive words with the task
 * (two common ones or one rare one); its weight is shared across its files,
 * so a 30-file feature PR says less about each file than a 2-file fix.
 */
export function pastChanges(
  history: { title: string; paths: string[] }[],
  taskWords: Set<string>,
  idf: (word: string) => number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const change of history) {
    if (!change.paths.length || change.paths.length > 40) continue;
    const words = new Set(tokenize(stripPrefix(change.title)));
    const strength = [...words]
      .filter((w) => taskWords.has(w))
      .reduce((n, w) => n + (idf(w) >= GENERIC_BELOW ? idf(w) : idf(w) / 2), 0);
    if (strength < 1.2) continue;
    const share = strength / Math.sqrt(change.paths.length);
    for (const path of change.paths)
      out.set(path, (out.get(path) ?? 0) + share);
  }
  return out;
}

/** Words of a leading "when/after/once/if …," clause: the event to hook into. */
export function triggerWords(task: string): string[] {
  const m = /^\s*(?:when|whenever|after|once|if|on)\s+([^,.;]+)[,.;]/i.exec(
    task,
  );
  return m ? tokenize(m[1]) : [];
}

/**
 * Where this codebase reads settings, for a "make X configurable" task: the
 * config type the planned files already use (e.g. AuthConfig), first by plan
 * rank. `refs` are references from planned files to declarations.
 */
export function settingsHome<
  T extends { name: string; kind: string; path: string },
>(planPaths: string[], refs: { from: string; to: T }[]): T | undefined {
  for (const path of planPaths) {
    const hit = refs.find(
      (r) =>
        r.from === path &&
        /Config$/.test(r.to.name) &&
        ['INTERFACE', 'TYPE', 'CLASS'].includes(r.to.kind),
    );
    if (hit) return hit.to;
  }
  return undefined;
}

/** Below this rarity a word is "common" (found in many files). */
const GENERIC_BELOW = 0.5;
/** How rare a word must be for a file named after it to count as "the" file. */
const NAMED_FOR_MIN = 0.6;
/** Rarity weighting only means something in a repository this big. */
const RARITY_MIN_FILES = 20;

/**
 * How rare each task word is in the repository (0.35 = everywhere, 1 =
 * almost nowhere), from the files whose path or declarations mention it.
 */
function wordRarity(
  files: PlanFile[],
  symbolsByFile: Map<string, PlanSymbol[]>,
  words: Set<string>,
): (word: string) => number {
  const n = files.length;
  if (n < RARITY_MIN_FILES) return () => 1;
  const df = new Map<string, number>();
  for (const file of files) {
    const seen = new Set(tokenize(file.path));
    for (const sym of symbolsByFile.get(file.id) ?? [])
      for (const t of tokenize(sym.qualifiedName)) seen.add(t);
    for (const w of words) if (seen.has(w)) df.set(w, (df.get(w) ?? 0) + 1);
  }
  return (word) => {
    const d = df.get(word) ?? 0;
    const rarity = Math.log((n + 1) / (d + 1)) / Math.log(n + 1);
    return Math.min(1, Math.max(0.35, rarity));
  };
}

/** Keep files scoring at least this share of the best match… */
const RELATIVE_CUTOFF = 0.4;
/** …but always the top few. */
const MIN_FILES = 2;
/** Unconfirmed decision links longer than this mean "a PR edited the file". */
const BROAD_LINES = 40;
export const isBroad = (d: {
  confirmed: boolean;
  startLine: number | null;
  endLine: number | null;
}) =>
  !d.confirmed &&
  !!d.startLine &&
  (d.endLine ?? d.startLine) - d.startLine + 1 > BROAD_LINES;

/** Task words that mean "where requests come in". */
export const ENTRY_WORDS = stemmed([
  'endpoint',
  'route',
  'api',
  'request',
  'url',
  'webhook',
  'page',
  'screen',
  'handler',
]);
/** "POST /api/search": a route registered in module-level code (parse-file). */
const ROUTE_SYMBOL = /^(GET|POST|PUT|PATCH|DELETE|DEL|ALL|OPTIONS|HEAD|USE) \//;
export const ENTRY_FILE =
  /(controller|routes?|router|handlers?|resolvers?|webhooks?|page)\.[cm]?[jt]sx?$|(^|\/)(routes|pages)\/|(^|\/)app\/api\/|(^|\/)(views|urls|routers?|endpoints)\.py$/i;

/** A path word in more than this share of files says nothing (src, app…). */
const PATH_NOISE_SHARE = 0.3;
/** Below this many files every word counts. */
const PATH_NOISE_MIN_FILES = 20;

/** Path words so common in this repository that they carry no meaning. */
export function pathNoise(paths: string[]): Set<string> {
  const noise = new Set<string>();
  if (paths.length < PATH_NOISE_MIN_FILES) return noise;
  const df = new Map<string, number>();
  for (const p of paths)
    for (const w of tokenize(p.slice(0, p.lastIndexOf('/') + 1)))
      df.set(w, (df.get(w) ?? 0) + 1);
  for (const [w, n] of df)
    if (n / paths.length > PATH_NOISE_SHARE) noise.add(w);
  return noise;
}

/** History counts only in repositories with more changes than this. */
export const HISTORY_MIN = 30;
/** Reciprocal rank fusion constant (Cormack et al. 2009). */
const RRF_K = 60;
/** Vue/Svelte components: their scripts carry many UI words. */
const SFC_WEIGHT = 0.7;
/** Pinned files move up to at least this index (the short map shows 4). */
const MAP_PIN_SLOT = 3;
/** Keep files whose fused score is at least this share of the best. */
const FUSED_CUTOFF = 0.5;

/**
 * Reciprocal rank fusion: each ranked list gives a file 1/(k + rank); the
 * sum ranks files that several independent signals agree on, without
 * weighing one signal's scores against another's.
 */
export function fuseRanks(
  lists: string[][],
  weights: number[] = [],
): Map<string, number> {
  const out = new Map<string, number>();
  lists.forEach((list, l) =>
    list.forEach((path, i) =>
      out.set(path, (out.get(path) ?? 0) + (weights[l] ?? 1) / (RRF_K + i + 1)),
    ),
  );
  return out;
}

/**
 * BM25 over each file's words (path, declaration names, and the words in
 * their comments and strings): finds "refund" in a file whose code says
 * `// refund: back to Free` though no name does.
 */
export function fullTextRank(
  files: PlanFile[],
  symbolsByFile: Map<string, PlanSymbol[]>,
  query: Map<string, number>,
  limit = 30,
  weight: (path: string) => number = () => 1,
): { path: string; score: number; hits: string[] }[] {
  const k1 = 1.2;
  const b = 0.75;
  const docs = files.map((f) => {
    const tf = new Map<string, number>();
    const add = (text: string) => {
      for (const t of tokenize(text)) tf.set(t, (tf.get(t) ?? 0) + 1);
    };
    add(f.path);
    for (const sym of symbolsByFile.get(f.id) ?? []) {
      add(sym.qualifiedName);
      if (sym.words) add(sym.words);
    }
    let len = 0;
    for (const n of tf.values()) len += n;
    return { path: f.path, tf, len };
  });
  const n = docs.length || 1;
  const avg = docs.reduce((x, d) => x + d.len, 0) / n || 1;
  const df = new Map<string, number>();
  for (const d of docs)
    for (const t of query.keys())
      if (d.tf.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
  return docs
    .map((d) => {
      let score = 0;
      const hits: string[] = [];
      for (const [t, weight] of query) {
        const f = d.tf.get(t);
        if (!f) continue;
        const idf = Math.log(
          1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5),
        );
        score +=
          weight *
          idf *
          ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avg)));
        hits.push(t);
      }
      // Docs, examples and tooling say the same words as the real code.
      score *= weight(d.path);
      score *= sidePathWeight(d.path);
      return { path: d.path, score, hits };
    })
    .filter((d) => d.score > 0 && !isTestPath(d.path))
    .sort((a, b2) => b2.score - a.score || a.path.localeCompare(b2.path))
    .slice(0, limit);
}

/**
 * Files that changed together with `seeds` in past changes (Zimmermann et
 * al. 2004): "who changed these also changed…". Needs two co-changes.
 */
export function coChanged(
  history: { paths: string[] }[],
  seeds: string[],
  limit = 10,
): string[] {
  const seedSet = new Set(seeds);
  const together = new Map<string, number>();
  for (const change of history) {
    if (change.paths.length > 40) continue;
    if (!change.paths.some((p) => seedSet.has(p))) continue;
    for (const p of change.paths)
      if (!seedSet.has(p) && !isTestPath(p))
        together.set(p, (together.get(p) ?? 0) + 1);
  }
  return [...together]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([p]) => p);
}

/**
 * The name a file is known by: its own name, or its folder's for an index
 * file (middleware/timeout/index.ts → "timeout").
 */
export function baseName(path: string): string {
  const parts = path.split('/');
  const own = (parts[parts.length - 1] ?? '').replace(/\.[^.]+$/, '');
  return own === 'index' && parts.length > 1 ? parts[parts.length - 2] : own;
}

/**
 * Files that mention a concept without doing the work rank below the code
 * that does: type declarations, constant tables, and per-platform adapters
 * kept beside the core (hono's adapters/aws-lambda/…).
 */
export function sidePathWeight(path: string): number {
  if (isTypesPath(path)) return 0.5;
  if (/(?:^|\/)(?:adapters?|platforms?)\/[^/]+\//.test(path)) return 0.5;
  if (/(?:^|[/.])(?:constants?|consts)\.[cm]?[jt]sx?$/.test(path)) return 0.6;
  return 1;
}

/**
 * Folders whose code is read far more than it is changed, in any framework:
 * docs and their code samples, examples and demos, scripts and tooling, CI,
 * benchmarks. Same words as the real code, so they'd crowd it out. Ranked
 * lower unless the task is about that kind of folder.
 */
const SIDE_ROLES: { path: RegExp; words: RegExp; weight: number }[] = [
  {
    path: /(^|\/)(docs?|docs_src|documentation|website|site|tutorials?|guides?)\//,
    words: /\b(docs?|documentation|tutorials?|guides?|website|readme)\b/,
    weight: 0.4,
  },
  {
    path: /(^|\/)(integration|samples?|examples?|demos?|playground|benchmarks?|bench)\//,
    words: /\b(samples?|examples?|demos?|playground|benchmarks?|bench)\b/,
    weight: 0.3,
  },
  {
    // Generated code and migration history: rewritten by tools, not by hand.
    path: /(\.gen\.|\.generated\.|_pb2(_grpc)?\.py$|\.pb\.go$|(^|\/)(generated|__generated__|gen)\/|(^|\/)migrations?\/|alembic\/versions\/)/,
    words: /\b(migrat\w*|generat\w*|codegen|regenerat\w*|schema|client)\b/,
    weight: 0.3,
  },
  {
    path: /(^|\/)(scripts?|tools?|tooling|bin|\.github|\.circleci|ci)\//,
    words: /\b(scripts?|release|publish|ci|workflows?|tooling|build|deploy)\b/,
    // Scripts are often real work (hooks, CLIs): only a light push down.
    weight: 0.8,
  },
];

/** 1 for core code; lower for docs, examples and tooling the task isn't about. */
export function roleWeight(path: string, task: string): number {
  const lower = task.toLowerCase();
  for (const role of SIDE_ROLES)
    if (role.path.test(path)) return role.words.test(lower) ? 1 : role.weight;
  return 1;
}

/**
 * Which side of an app a task is about, from how people describe it. UI
 * tasks talk about what users see; server tasks about data and endpoints.
 * Framework-agnostic: React, Vue, Svelte, Django templates, Rails views…
 */
const UI_WORDS =
  /\b(pages?|button|landing|footer|header|navbar|nav|menu|sidebar|modal|dialog|popup|tooltip|banner|hero|card|layout|style|styles|css|colou?r|theme|dark mode|light mode|responsive|mobile|icons?|logo|font|copy|text|link|tab|form|input|dropdown|toast|ui|ux|screen|view|display|show|shows|visible|hidden|click|spinner|loading|animation|component)\b/g;
const SERVER_WORDS =
  /\b(endpoints?|api|database|db|migrations?|schema|query|queries|sql|jobs?|queue|worker|cron|webhooks?|tokens?|session|server|backend|cache|rate limit|throttl\w*|model|orm|index|retry|timeout|email|smtp|logging|logs?|metrics|auth\w*|permissions?|payload|request|response|status code|http)\b/g;

const UI_PATH =
  /\.(tsx|jsx|vue|svelte|css|scss|html)$|(^|\/)(components?|pages?|views?|screens?|ui|styles?|frontend|client|templates?|layouts?|hooks)\//;
const SERVER_PATH =
  /(^|\/)(api|server|backend|controllers?|services?|routes?|routers?|models?|migrations?|jobs?|workers?|db|database|prisma|repositories|handlers?|middlewares?|modules)\//;

/** Boost files on the side of the app the task is about. 1 when unclear. */
export function areaWeight(path: string, task: string): number {
  const lower = task.toLowerCase();
  const ui = lower.match(UI_WORDS)?.length ?? 0;
  const server = lower.match(SERVER_WORDS)?.length ?? 0;
  if (ui === server) return 1;
  const isUi = UI_PATH.test(path);
  const isServer = !isUi && SERVER_PATH.test(path);
  if (!isUi && !isServer) return 1;
  const uiTask = ui > server;
  if (uiTask) return isUi ? 1.4 : 0.75;
  return isServer ? 1.2 : 0.85;
}

export function expandKeywords(words: string[]): string[] {
  const out = new Set(words);
  for (const w of words) for (const s of SYNONYMS.get(w) ?? []) out.add(s);
  return [...out];
}

export function buildPlan(input: PlanInput): Plan {
  const targets = input.targets ?? [];
  // A target that looks like a file ("auth/auth.controller.ts") points at it.
  const isFileLike = (t: string) =>
    t.includes('/') || /\.([cm]?[jt]sx?|pyi?)$/.test(t);
  // The agent's translation counts as the task's own words. Paths add only
  // their telling folder and file names: "apps/api/src/modules/mcp" adds
  // "mcp", not "api" (which would also make it look like an endpoint task).
  const noise = pathNoise(input.files.map((f) => f.path));
  const pathWords = taskWords(
    [...input.hints, ...targets.filter(isFileLike)].join(' '),
  ).filter((w) => !noise.has(w));
  const keywords = [
    ...new Set([
      ...taskWords(
        [
          // Brand casing ("cURL", "iOS") is one word, not "c" + "url".
          input.task.replace(/\b([a-z])([A-Z]{2,})\b/g, (w) => w.toLowerCase()),
          ...(input.terms ?? []),
          ...targets.filter((t) => !isFileLike(t)),
        ].join(' '),
      ),
      ...pathWords,
    ]),
  ];
  const keySet = new Set(expandKeywords(keywords));
  const pathById = new Map(input.files.map((f) => [f.id, f.path]));

  const symbolsByFile = new Map<string, PlanSymbol[]>();
  for (const sym of input.symbols) {
    const list = symbolsByFile.get(sym.fileId) ?? [];
    list.push(sym);
    symbolsByFile.set(sym.fileId, list);
  }
  const decisionsByPath = new Map<string, PlanDecision[]>();
  for (const d of input.decisions) {
    if (isBroad(d)) continue;
    if (d.fromTitle && !d.confirmed) continue;
    const list = decisionsByPath.get(d.path) ?? [];
    list.push(d);
    decisionsByPath.set(d.path, list);
  }
  const hints = [...input.hints, ...targets.filter(isFileLike)].map((h) =>
    h.replace(/^\.?\//, '').toLowerCase(),
  );
  // File names the task mentions ("insomniaEnv.ts:32" in a stack trace).
  const mentioned = new Set(
    [
      ...input.task.matchAll(
        /\b([\w.-]+\.(?:[cm]?[jt]sx?|vue|svelte|pyi?))\b/g,
      ),
    ].map((m) => m[1].toLowerCase()),
  );

  const original = new Set(keywords);
  // Code named exactly in the task ("rename TokenService.hashToken") is the
  // strongest signal there is: its file goes first, the symbol at the top.
  const named = namedSymbols(input.task, input.symbols);
  // Names the agent passed explicitly: exact matches, however short.
  for (const sym of input.symbols)
    if (targets.some((t) => t === sym.qualifiedName || t === sym.name))
      named.add(sym.id);
  // "When a member is removed, revoke…": the trigger is where the new code
  // hooks in, so files matching the "when" clause rank alongside the action.
  const trigger = new Set(triggerWords(input.task));
  const idf = wordRarity(input.files, symbolsByFile, keySet);
  // What similar past changes touched: "rate limiting" PRs edited the files
  // with the throttle, whatever those files are called. Learned per repo.
  // History is its own ranked list below, and only where there's enough of
  // it: in a young repository it points at whatever was edited last.
  const history = input.history ?? [];
  const useHistory = history.length > HISTORY_MIN;
  // Matched on what the task says, not on the folder it was pointed at.
  const said = new Set([...original].filter((w) => !pathWords.includes(w)));
  const pastBonus = useHistory
    ? pastChanges(history, said, idf)
    : new Map<string, number>();
  const symbolCount = new Map<string, number>();
  for (const f of input.files)
    symbolCount.set(f.path, symbolsByFile.get(f.id)?.length ?? 0);
  /**
   * Weights every signal shares: huge files (an error catalogue, a
   * 6,000-line service), which match a word of almost any task, count less.
   */
  const scopeWeight = (path: string): number => {
    let w = 1;
    // Components carry many words (labels, handlers) in their script;
    // a match there counts a little less than in the logic they call.
    if (/\.(vue|svelte)$/.test(path)) w *= SFC_WEIGHT;
    const n = symbolCount.get(path) ?? 0;
    if (n > 40) w /= 1 + 0.35 * Math.log2(n / 40);
    return w;
  };
  const scored: PlannedFile[] = [];
  /** Weak matches: kept only if they import a strong match (e.g. its controller). */
  const weak: PlannedFile[] = [];
  for (const file of input.files) {
    const lower = file.path.toLowerCase();
    const slash = file.path.lastIndexOf('/');
    // middleware/timeout/index.ts is named for its folder ("timeout").
    const base = baseName(file.path);
    const stemTokens = tokenize(base);
    const dirTokens = tokenize(file.path.slice(0, Math.max(slash, 0)));
    // Words from the task count fully, synonyms only nudge, and words found
    // all over the repo ("token") count less than rare ones ("throttle").
    const weight = (t: string) => (original.has(t) ? 1 : 0.4) * idf(t);
    const matched = new Set<string>();
    let score = 0;

    const nameHits = matches(stemTokens, keySet);
    for (const t of nameHits) {
      score += 3 * weight(t);
      matched.add(t);
    }
    // A file named for what the task is about ("freshness" → freshness.ts,
    // "repo map" → repo-map.ts) is where that thing lives: it stays in the
    // brief even beside files matching more words, and its main function
    // leads its symbols.
    // Only for distinctive words: "plan" names too many files to count.
    const baseWords = base
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean);
    const namedFor =
      stemTokens.length > 0 &&
      // Every word of the name: "not-found" isn't named for "found".
      baseWords.length === stemTokens.length &&
      stemTokens.every((t) => original.has(t)) &&
      Math.max(...stemTokens.map((t) => idf(t))) >= NAMED_FOR_MIN;
    for (const t of matches(dirTokens, keySet)) {
      if (!matched.has(t)) score += 1 * weight(t);
      matched.add(t);
    }
    const symbols = symbolsByFile.get(file.id) ?? [];
    let symbolScore = 0;
    const relevant: { sym: PlanSymbol; hits: number }[] = [];
    for (const sym of symbols) {
      const hits = matches(tokenize(sym.qualifiedName), keySet);
      if (!hits.length) continue;
      hits.forEach((h) => matched.add(h));
      const strength = hits.reduce((n, h) => n + weight(h), 0);
      symbolScore += 2 * strength;
      // A name made only of the task's words ("refresh") beats one that
      // merely contains one ("refreshCookie").
      const own = tokenize(sym.name);
      const exact = own.length > 0 && own.every((t) => keySet.has(t));
      // The file's own main function (buildRepoMap in repo-map.ts).
      const main = namedFor && stemTokens.every((t) => own.includes(t)) ? 1 : 0;
      relevant.push({ sym, hits: strength + (exact ? 0.5 : 0) + main });
    }
    // Whether the file is a real match uses every matching symbol (as before);
    // its rank counts mainly its best three, so a huge file can't win by size.
    const gateBoost = Math.min(symbolScore, 10);
    symbolScore = relevant
      .map((r) => r.hits)
      .sort((a, b) => b - a)
      .reduce((n, h, i) => n + (i < 3 ? 2 : 0.5) * h, 0);
    score += Math.min(symbolScore, 10);
    const gateExtra = gateBoost - Math.min(symbolScore, 10);
    const decisions = decisionsByPath.get(file.path) ?? [];
    let decisionScore = 0;
    for (const d of decisions) {
      const hits = matches(
        tokenize(`${d.summary} ${d.rationale ?? ''}`),
        keySet,
      );
      hits.forEach((h) => original.has(h) && matched.add(h));
      if (hits.some((h) => original.has(h))) decisionScore += 2;
    }
    score += Math.min(decisionScore, 4);
    // Files that cover more of the task's own words rank higher; words that
    // appear all over the repo count as half a match.
    const own = [...matched].filter((t) => original.has(t));
    const reach = own.reduce((n, t) => n + idf(t), 0);
    score += 2 * reach * reach;
    if (own.filter((t) => trigger.has(t)).length >= 2) score += 6;
    const past = Math.min(8, 3 * (pastBonus.get(file.path) ?? 0));
    if (past >= 1) matched.add('similar past changes');
    const coverage = own.filter((t) => idf(t) >= GENERIC_BELOW).length;
    const hinted = hints.some((h) => lower === h)
      ? 20
      : hints.some((h) => h && lower.includes(h))
        ? 8
        : 0;
    score += hinted;
    if (mentioned.has(file.path.slice(slash + 1).toLowerCase())) score += 20;
    const namedHere = symbols.filter((sym) => named.has(sym.id));
    if (namedHere.length) {
      score += 20;
      for (const sym of namedHere) {
        const seen = relevant.find((r) => r.sym.id === sym.id);
        if (seen) seen.hits += 10;
        else relevant.push({ sym, hits: 10 });
      }
    }
    if (isTestPath(file.path)) score *= 0.3;
    score *=
      roleWeight(file.path, input.task) * areaWeight(file.path, input.task);
    score *= sidePathWeight(file.path);
    // A compound file name holds the task's word ("curl" in curlparser.ts).
    const lowerBase = base.toLowerCase();
    for (const t of original)
      if (t.length >= 4 && !matched.has(t) && lowerBase.includes(t)) {
        score += 2 * weight(t);
        matched.add(t);
      }
    score *= scopeWeight(file.path);
    if (score <= 0) continue;

    // Need two of the task's words, or one strong signal, unless pointed at.
    const strong =
      hinted > 0 ||
      namedFor ||
      namedHere.length > 0 ||
      past >= 3 ||
      coverage >= Math.min(2, original.size) ||
      score + gateExtra >= 9;

    const dependents = input.importers.get(file.path)?.length ?? 0;
    (strong ? scored : weak).push({
      path: file.path,
      score: Math.round(score * 10) / 10,
      matched: [...matched],
      symbols: relevant
        .sort((a, b) => b.hits - a.hits || b.sym.usedBy - a.sym.usedBy)
        .slice(0, 5)
        .map((r) => r.sym),
      decisions: [...decisions]
        .sort((a, b) => Number(b.confirmed) - Number(a.confirmed))
        .slice(0, 2),
      dependents,
      coverage,
      ...(namedFor ? { namedFor } : {}),
      deadCode: input.deadCode.get(file.path) ?? [],
    });
  }
  for (const candidate of weak) {
    const neighbour = scored.find((f) =>
      input.importers.get(f.path)?.includes(candidate.path),
    );
    if (neighbour && candidate.symbols.length) {
      candidate.score = Math.round((candidate.score + 3) * 10) / 10;
      scored.push(candidate);
    }
  }
  const limit = input.limit ?? 8;
  const byScore = (a: PlannedFile, b: PlannedFile) =>
    b.score - a.score || a.path.localeCompare(b.path);
  const ranked = scored.filter((f) => !isTestPath(f.path)).sort(byScore);
  // Stay in the area of the best matches: a file in another module that
  // shares only common words and has no import link to them counts half.
  // "When a member is removed, revoke their apps" spans two modules: any
  // area with a file matching three or more of the task's distinctive words
  // is part of the change too, not just the top two files' areas.
  const anchors = new Set([
    ...ranked.slice(0, 2).map((f) => areaOf(f.path)),
    ...ranked.filter((f) => f.coverage >= 3).map((f) => areaOf(f.path)),
  ]);
  const anchorFiles = ranked.filter((f) => anchors.has(areaOf(f.path)));
  for (const f of ranked) {
    if (anchors.has(areaOf(f.path))) continue;
    const linked = anchorFiles.some(
      (a) =>
        input.importers.get(a.path)?.includes(f.path) ||
        input.importers.get(f.path)?.includes(a.path),
    );
    if (!linked) f.score = Math.round(f.score * 5) / 10;
  }
  ranked.sort(byScore);
  // Drop the long tail: files far below the best match are usually noise
  // (e.g. every file that mentions "token" for a refresh-token task).
  const cutoff = (ranked[0]?.score ?? 0) * RELATIVE_CUTOFF;
  const bestCoverage = Math.max(0, ...ranked.map((f) => f.coverage));
  const isHinted = (f: PlannedFile) =>
    hints.some((h) => h && f.path.toLowerCase().includes(h));
  // When some files match several of the task's words, a file matching just
  // one ("token") only stays if it imports one of them (its controller…).
  const importsStrong = (f: PlannedFile) =>
    ranked.some(
      (g) => g.coverage >= 2 && input.importers.get(g.path)?.includes(f.path),
    );
  const structural = ranked.filter(
    (f, i) =>
      isHinted(f) ||
      // Code the task names is part of it, whichever module it's in.
      f.symbols.some((sym) => named.has(sym.id)) ||
      ((i < MIN_FILES || f.score >= cutoff) &&
        (bestCoverage < 2 ||
          f.coverage >= 2 ||
          f.namedFor ||
          importsStrong(f))),
  );

  // Independent signals, each a ranked list, fused by rank (not by score):
  // names and paths (above), full text incl. comments and strings, and past
  // changes with the files that change together with the best matches.
  const query = new Map<string, number>();
  for (const w of keySet) query.set(w, original.has(w) ? 1 : 0.4);
  const text = fullTextRank(
    input.files,
    symbolsByFile,
    query,
    30,
    (p) =>
      roleWeight(p, input.task) * areaWeight(p, input.task) * scopeWeight(p),
  );
  const pastList = [...pastBonus]
    .map(
      ([path, v]) =>
        [path, v * roleWeight(path, input.task) * scopeWeight(path)] as const,
    )
    .filter(([path, v]) => v >= 0.3 && !isTestPath(path))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([path]) => path);
  const known = new Set(input.files.map((f) => f.path));
  const lists = [
    structural.map((f) => f.path),
    text.map((t) => t.path),
    pastList.filter((p) => known.has(p)),
    (input.semantic ?? []).filter((p) => known.has(p) && !isTestPath(p)),
  ];
  // Keywords sure (the best file matches several task words): meaning
  // only adds noise. Unsure (symptom words): let meaning in.
  const semanticOn =
    input.semanticGate === undefined || bestCoverage < input.semanticGate;
  const fused = fuseRanks(lists, [
    1,
    1,
    1,
    semanticOn ? (input.semanticWeight ?? 1) : 0,
  ]);
  // A file the report names (a stack-trace frame) outranks any word match.
  const baseCount = new Map<string, number>();
  for (const f of input.files) {
    const b = f.path.slice(f.path.lastIndexOf('/') + 1).toLowerCase();
    baseCount.set(b, (baseCount.get(b) ?? 0) + 1);
  }
  for (const f of input.files) {
    const b = f.path.slice(f.path.lastIndexOf('/') + 1).toLowerCase();
    // "index.ts" names nothing; "insomniaColl.ts" names one file.
    if (mentioned.has(b) && (baseCount.get(b) ?? 0) <= 2)
      fused.set(f.path, (fused.get(f.path) ?? 0) + 3 / (RRF_K + 1));
  }
  // Callers of the two best matches: a bug reported against one module is
  // often fixed in the code that calls it (session.save() in the request
  // context, not in the session class).
  if (input.callersWeight && input.fileCallers) {
    const top = [...fused]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([p]) => p);
    const count = new Map<string, number>();
    for (const p of top)
      for (const c of input.fileCallers.get(p) ?? [])
        if (!top.includes(c) && known.has(c) && !isTestPath(c))
          count.set(c, (count.get(c) ?? 0) + 1);
    [...count]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .forEach(([p], i) =>
        fused.set(
          p,
          (fused.get(p) ?? 0) + input.callersWeight! / (RRF_K + i + 1),
        ),
      );
  }
  // Files that changed together with the two best matches: related files,
  // added after the matches rather than competing with them.
  const related = useHistory
    ? coChanged(
        history,
        [...fused]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
          .map(([p]) => p),
      ).filter((p) => known.has(p) && !fused.has(p))
    : [];
  const byPath = new Map<string, PlannedFile>();
  for (const f of [...scored, ...weak]) byPath.set(f.path, f);
  const textHits = new Map(text.map((t) => [t.path, t.hits]));
  const fileByPath = new Map(input.files.map((f) => [f.path, f]));
  /** A file found only by full text or history: its best-matching code. */
  const describe = (path: string): PlannedFile | null => {
    const file = fileByPath.get(path);
    if (!file) return null;
    const hits = textHits.get(path) ?? [];
    const symbols = (symbolsByFile.get(file.id) ?? [])
      .map((sym) => ({
        sym,
        n: matches(tokenize(`${sym.qualifiedName} ${sym.words ?? ''}`), keySet)
          .length,
      }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || b.sym.usedBy - a.sym.usedBy)
      .slice(0, 5)
      .map((x) => x.sym);
    const own = hits.filter((t) => original.has(t));
    return {
      path,
      score: 0,
      matched: hits,
      symbols,
      decisions: [],
      dependents: input.importers.get(path)?.length ?? 0,
      coverage: own.filter((t) => idf(t) >= GENERIC_BELOW).length,
      deadCode: input.deadCode.get(path) ?? [],
    };
  };
  const best = Math.max(0, ...fused.values());
  // Pinned: a file the agent named exactly (not every file under a folder it
  // passed), a file named for the task, or one holding code the task names.
  const pinned = (f: PlannedFile) =>
    hints.some((h) => f.path.toLowerCase() === h) ||
    !!f.namedFor ||
    f.symbols.some((sym) => named.has(sym.id));
  const files = [...fused]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .flatMap(([path, value], i) => {
      const f = byPath.get(path) ?? describe(path);
      if (!f) return [];
      if (!(pinned(f) || i < MIN_FILES || value >= best * FUSED_CUTOFF))
        return [];
      // Shown as the fused score ×1000 (readable; only the order matters).
      f.score = Math.round(value * 10_000) / 10;
      if (
        pastList.includes(path) &&
        !f.matched.includes('similar past changes')
      )
        f.matched.push('similar past changes');
      return [f];
    })
    .slice(0, limit);
  for (const path of related) {
    if (files.length >= limit) break;
    const f = byPath.get(path) ?? describe(path);
    if (!f) continue;
    f.score = 0;
    f.matched.push('changes together with the files above');
    files.push(f);
  }
  // Named in the task, or named for it: on the short map whatever its rank.
  for (const f of [...files]) {
    const at = files.indexOf(f);
    if (at > MAP_PIN_SLOT && pinned(f)) {
      files.splice(at, 1);
      files.splice(MAP_PIN_SLOT, 0, f);
    }
  }
  // "Add X to the Y endpoint": start where the request comes in, even if a
  // helper file matches more words.
  if (keywords.some((k) => ENTRY_WORDS.has(k))) {
    // Route files by name, or files registering routes (an Express server.ts).
    const routesIn = new Set(
      input.symbols
        .filter((s) => ROUTE_SYMBOL.test(s.name))
        .map((s) => pathById.get(s.fileId)),
    );
    // Never an example app or a test: those register routes too, but the
    // change goes in the library's own code.
    const isEntry = (f: PlannedFile) =>
      (ENTRY_FILE.test(f.path) || routesIn.has(f.path)) &&
      f.symbols.length > 0 &&
      !isDemoPath(f.path) &&
      !isTestPath(f.path);
    const at = files.findIndex(isEntry);
    // Otherwise an entry file that reaches the best match within two imports
    // (controller → service → helper).
    const top = files[0]?.path;
    const near = new Set(top ? (input.importers.get(top) ?? []) : []);
    for (const p of [...near])
      for (const q of input.importers.get(p) ?? []) near.add(q);
    const entry =
      at >= 0
        ? files.splice(at, 1)[0]
        : ranked
            .slice(0, limit * 2)
            .find((f) => isEntry(f) && near.has(f.path) && !files.includes(f));
    if (entry) {
      entry.entry = true;
      files.unshift(entry);
      if (files.length > limit) files.pop();
    }
  }

  const reuse = input.symbols
    .filter((sym) => REUSABLE_KINDS.has(sym.kind) && sym.usedBy > 0)
    .map((sym) => ({
      sym,
      path: pathById.get(sym.fileId) ?? '',
      hits: matches(tokenize(sym.qualifiedName), keySet).reduce(
        (n, t) => n + (original.has(t) ? 1 : 0.4) * idf(t),
        0,
      ),
    }))
    // One common word ("token") isn't enough to suggest reusing something.
    .filter((r) => r.hits >= 0.9 && r.path && !isTestPath(r.path))
    .sort((a, b) => b.hits - a.hits || b.sym.usedBy - a.sym.usedBy)
    .slice(0, 8)
    .map((r) => ({ ...r.sym, path: r.path }));

  const guardrails: string[] = [];
  // Only a rename risks touching a same-named symbol by mistake.
  const renaming = /\brenam/i.test(input.task);
  for (const sym of input.symbols.filter((x) => renaming && named.has(x.id))) {
    for (const other of input.symbols) {
      if (other.name !== sym.name || named.has(other.id)) continue;
      guardrails.push(
        `Not the same: ${other.qualifiedName} in ${pathById.get(other.fileId) ?? '?'} is a different ${other.name}; leave it.`,
      );
    }
  }
  for (const f of files) {
    for (const d of f.decisions.filter((x) => x.confirmed)) {
      guardrails.push(
        `Keep: "${d.summary}" (${f.path}${d.startLine ? ` L${d.startLine}${d.endLine && d.endLine !== d.startLine ? `–${d.endLine}` : ''}` : ''}${d.pullRequest ? `, PR #${d.pullRequest}` : ''})`,
      );
    }
    if (f.dependents >= 8) {
      guardrails.push(
        `${f.path} is imported by ${f.dependents} files: keep its exported signatures stable, or update every caller in the same change.`,
      );
    }
    if (f.deadCode.length) {
      guardrails.push(
        `${f.path} has unused code (${f.deadCode.slice(0, 3).join(', ')}): don't build on it; delete it if it gets in the way.`,
      );
    }
  }
  for (const f of files) {
    for (const d of f.decisions.filter((x) => !x.confirmed).slice(0, 1)) {
      guardrails.push(
        `Probably intentional: "${d.summary}" (${f.path}${d.pullRequest ? `, PR #${d.pullRequest}` : ''})`,
      );
    }
  }

  const found = testsFor(
    files.map((f) => f.path),
    input.files.map((f) => f.path),
    input.importers,
  );
  const tests = new Set(found.direct);

  const buckets = new Map<string, string[]>();
  for (const f of files) {
    const layer =
      LAYERS.find((l) => l.test.test(f.path))?.title ?? 'Core logic';
    const list = buckets.get(layer) ?? [];
    list.push(f.path);
    buckets.set(layer, list);
  }
  const steps = LAYERS.filter((l) => buckets.has(l.title)).map((l) => ({
    title: l.title,
    files: buckets.get(l.title) ?? [],
  }));

  return {
    keywords,
    named: [...named],
    confidence: confidenceOf(files, named.size > 0),
    files,
    reuse,
    guardrails: [...new Set(guardrails)].slice(0, 10),
    tests: [...tests].sort().slice(0, 10),
    steps,
    ...(input.debug
      ? {
          lists: {
            structural: lists[0],
            text: lists[1],
            past: lists[2],
            related,
            features: Object.fromEntries(
              [...new Set([...lists.flat(), ...related])].map((path) => {
                const f = byPath.get(path);
                const t = text.find((x) => x.path === path);
                const pathTokens = new Set(tokenize(path));
                const ownWords = [...original];
                return [
                  path,
                  [
                    f?.score ?? 0,
                    t?.score ?? 0,
                    t ? text.indexOf(t) + 1 : 0,
                    t?.hits.filter((h) => original.has(h)).length ?? 0,
                    f?.coverage ?? 0,
                    pastBonus.get(path) ?? 0,
                    related.includes(path) ? 1 : 0,
                    input.importers.get(path)?.length ?? 0,
                    ownWords.filter((w) => pathTokens.has(w)).length,
                    ownWords.reduce(
                      (n, w) => n + (pathTokens.has(w) ? idf(w) : 0),
                      0,
                    ),
                    f?.namedFor ? 1 : 0,
                    roleWeight(path, input.task),
                    areaWeight(path, input.task),
                    (symbolsByFile.get(fileByPath.get(path)?.id ?? '') ?? [])
                      .length,
                    fused.get(path) ?? 0,
                    original.size,
                  ],
                ];
              }),
            ),
          },
        }
      : {}),
  };
}

/**
 * Symbols the task names exactly: "TokenService.hashToken", or a distinctive
 * identifier such as "hashToken" (camelCase/PascalCase, 6+ characters).
 */
export function namedSymbols(
  task: string,
  symbols: { id: string; name: string; qualifiedName: string }[],
): Set<string> {
  const idents = new Set(
    task.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g) ?? [],
  );
  const distinctive = (n: string) =>
    (n.length >= 6 && /[a-z][A-Z]|^[A-Z][a-z]+[A-Z]/.test(n)) ||
    // snake_case names ("url_for", "save_session") are as specific.
    (n.length >= 5 && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(n));
  const out = new Set<string>();
  for (const sym of symbols) {
    if (idents.has(sym.qualifiedName) && sym.qualifiedName.includes('.'))
      out.add(sym.id);
    else if (distinctive(sym.name) && idents.has(sym.name)) out.add(sym.id);
  }
  // A qualified hit ("TokenService.hashToken") is precise: drop same-named
  // symbols elsewhere that only matched the bare name.
  const qualified = symbols.filter(
    (s) =>
      out.has(s.id) &&
      idents.has(s.qualifiedName) &&
      s.qualifiedName.includes('.'),
  );
  if (qualified.length)
    for (const sym of symbols)
      if (
        out.has(sym.id) &&
        !qualified.includes(sym) &&
        qualified.some((q) => q.name === sym.name)
      )
        out.delete(sym.id);
  return out;
}

/** Plain-text search over symbols, for "is there already a function for X?" */
export function findSymbols(
  query: string,
  symbols: PlanSymbol[],
  pathById: Map<string, string>,
  limit = 10,
): (PlanSymbol & { path: string; score: number })[] {
  const keys = new Set(tokenize(query));
  const exact = query.trim().toLowerCase();
  return symbols
    .map((sym) => {
      const path = pathById.get(sym.fileId) ?? '';
      const hits = matches(tokenize(sym.qualifiedName), keys).length;
      // Words only its comments or strings use count a third of a name's.
      const said = sym.words
        ? matches(tokenize(sym.words), keys).filter(
            (w) => !tokenize(sym.qualifiedName).includes(w),
          ).length
        : 0;
      const named =
        sym.name.toLowerCase() === exact ||
        sym.qualifiedName.toLowerCase() === exact;
      const score =
        (named ? 10 : 0) +
        hits * 3 +
        said +
        Math.min(sym.usedBy, 10) * 0.2 +
        (sym.exported ? 0.5 : 0) -
        (isTestPath(path) ? 5 : 0);
      return { ...sym, path, score, hits, said, named };
    })
    .filter((r) => (r.hits > 0 || r.said >= 2 || r.named) && r.path)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map((r) => ({
      id: r.id,
      fileId: r.fileId,
      name: r.name,
      qualifiedName: r.qualifiedName,
      kind: r.kind,
      startLine: r.startLine,
      endLine: r.endLine,
      exported: r.exported,
      usedBy: r.usedBy,
      path: r.path,
      score: r.score,
    }));
}

export interface TestsFound {
  /** Tests that import the file, or sit next to it (x.ts → x.spec.ts). */
  direct: string[];
  /** Tests that import a file which imports it. */
  indirect: { path: string; via: string }[];
  /** Requested paths that aren't in the scan. */
  unknown: string[];
}

/** Test names too generic to match a folder by name. */
const GENERIC_STEMS = new Set([
  'app',
  'src',
  'lib',
  'utils',
  'index',
  'main',
  'test',
  'api',
  'web',
  'modules',
  'common',
  'core',
]);
const TEST_SUFFIX = /\.(test|spec|e2e-spec)\.[^.]+$/;
/** pytest names: tests for users.py are test_users.py or users_test.py. */
const testStem = (p: string) =>
  p
    .replace(TEST_SUFFIX, '')
    .replace(/(^|\/)test_([^/]+)\.py$/, '$1$2')
    .replace(/_test\.py$/, '')
    .replace(/\.([cm]?[jt]sx?|pyi?)$/, '');

/**
 * The tests worth running after changing `paths`, from the import graph:
 * direct importers and same-name test files first, then tests one import
 * away. Running these instead of the whole suite saves time, and the test
 * output an agent has to read.
 */
/** Imported by more files than this: a shared hub, not a feature file. */
const HUB_IMPORTERS = 6;

export interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const E2E_TEST = /\.e2e-spec\.|\.e2e\.|(^|\/)e2e\//;

/**
 * The commands that run `files` (relative to the package at `root`), from its
 * package.json: the right runner, and the package's e2e script for e2e
 * files (they need their own config). Unknown runner: both common ones.
 */
export function testCommands(
  root: string,
  files: string[],
  pkg: PackageJson | null,
): string[] {
  const python = files.filter((f) => /\.py$/.test(f));
  if (python.length) {
    const rest = testCommands(
      root,
      files.filter((f) => !python.includes(f)),
      pkg,
    );
    return [`- ${root || '.'}: python -m pytest ${python.join(' ')}`, ...rest];
  }
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const runner = deps.vitest ? 'npx vitest run' : deps.jest ? 'npx jest' : null;
  const e2eScript = pkg?.scripts?.['test:e2e'] ? 'test:e2e' : null;
  const e2e = e2eScript ? files.filter((f) => E2E_TEST.test(f)) : [];
  const unit = files.filter((f) => !e2e.includes(f));
  const where = root || '.';
  const out: string[] = [];
  if (unit.length)
    out.push(
      runner
        ? `- ${where}: ${runner} ${unit.join(' ')}`
        : `- ${where}: npx jest ${unit.join(' ')}   (or: npx vitest run ${unit.join(' ')})`,
    );
  if (e2e.length)
    out.push(
      `- ${where} (e2e, needs the test database): npm run ${e2eScript} -- ${e2e.join(' ')}`,
    );
  return out;
}

/**
 * Tests in the order of the files they cover (rank order of the brief), so
 * a cut-off list keeps the tests for the files that matter most.
 */
export function orderTests(tests: string[], files: string[]): string[] {
  const base = testStem;
  const dir = (p: string) => p.slice(0, p.lastIndexOf('/'));
  const rank = (t: string) => {
    const same = files.findIndex((f) => base(f) === base(t));
    if (same >= 0) return same;
    const near = files.findIndex((f) => dir(f) === dir(t));
    return near >= 0 ? files.length + near : 2 * files.length;
  };
  return tests
    .map((t, i) => ({ t, i, r: rank(t) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.t);
}

export function testsFor(
  paths: string[],
  allPaths: string[],
  importers: Map<string, string[]>,
  maxIndirect = 15,
): TestsFound {
  const known = new Set(allPaths);
  const testsByBase = new Map<string, string[]>();
  for (const p of allPaths) {
    if (!isTestPath(p)) continue;
    const base = testStem(p).replace(/(^|\/)(__tests__|tests?)\//, '$1');
    const list = testsByBase.get(base) ?? [];
    list.push(p);
    testsByBase.set(base, list);
  }
  const direct = new Set<string>();
  const indirect = new Map<string, string>();
  /** Which planned file (by rank) led to each indirect test. */
  const rank = new Map<string, number>();
  const unknown: string[] = [];
  const targets = paths.map((p) => p.replace(/^\.?\//, ''));
  for (const path of targets) {
    if (!known.has(path)) {
      unknown.push(path);
      continue;
    }
    if (isTestPath(path)) direct.add(path);
    for (const t of testsByBase.get(path.replace(/\.[^.]+$/, '')) ?? [])
      direct.add(t);
    // A widely shared file (a DTO imported by 11 files) is imported by many
    // unrelated tests; listing them all sends the agent into slow, failing
    // runs. Its own spec still counts; the rest come via closer files.
    const hub = (importers.get(path)?.length ?? 0) > HUB_IMPORTERS;
    for (const importer of importers.get(path) ?? []) {
      if (isTestPath(importer)) {
        if (!hub) direct.add(importer);
        continue;
      }
      if (hub) continue;
      for (const second of importers.get(importer) ?? []) {
        if (isTestPath(second) && !indirect.has(second)) {
          indirect.set(second, importer);
          rank.set(second, targets.indexOf(path) + 0.5);
        }
      }
    }
  }
  // End-to-end tests call routes over HTTP, so imports don't connect them to
  // the code: match "test/auth.e2e-spec.ts" to files under ".../auth/".
  for (const path of targets) {
    if (!known.has(path)) continue;
    const folders = path.split('/').slice(0, -1);
    for (const t of allPaths) {
      if (!isTestPath(t) || direct.has(t) || indirect.has(t)) continue;
      const stem = t
        .slice(t.lastIndexOf('/') + 1)
        .replace(/\.(e2e-spec|e2e|spec|test)\.[^.]+$/, '');
      if (!GENERIC_STEMS.has(stem) && folders.includes(stem)) {
        indirect.set(t, `name matches ${stem}/`);
        // A test named after the planned file's own folder comes first.
        rank.set(t, targets.indexOf(path));
      }
    }
  }
  for (const d of direct) indirect.delete(d);
  return {
    direct: [...direct].sort(),
    indirect: [...indirect.entries()]
      .sort(
        (a, b) =>
          (rank.get(a[0]) ?? 99) - (rank.get(b[0]) ?? 99) ||
          a[0].localeCompare(b[0]),
      )
      .slice(0, maxIndirect)
      .map(([path, via]) => ({ path, via })),
    unknown,
  };
}

/**
 * Re-rank show_pattern candidates: for "…an endpoint" style questions, an
 * example used from a controller/route beats a same-named constant used
 * elsewhere; widely used examples beat one-offs.
 */
export function rerankPatterns<T extends { id: string; score: number }>(
  query: string,
  candidates: T[],
  callers: Map<string, string[]>,
): T[] {
  const entryTask = tokenize(query).some((w) => ENTRY_WORDS.has(w));
  return candidates
    .map((c) => {
      const from = callers.get(c.id) ?? [];
      const live = from.filter((p) => !isTestPath(p));
      let score = c.score + Math.min(live.length, 10) * 0.2;
      if (entryTask && live.some((p) => ENTRY_FILE.test(p))) score += 4;
      return { ...c, score };
    })
    .sort((a, b) => b.score - a.score);
}
