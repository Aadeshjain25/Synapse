import { api } from "./api";
import { visitorHeaders } from "./visitor";
import type {
  ExploreFile,
  ExploreOverview,
  FileStory,
  Finding,
  Source,
} from "./explore";

/** Public repo pages: explore any public GitHub repository, no account. */

export interface PublicRepoState {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  htmlUrl: string | null;
  status: "queued" | "running" | "ready" | "failed";
  error: string | null;
  scannedAt: string | null;
  commitSha: string | null;
  /** PR history read; code results (Ask, Cleanup, Files) come before it. */
  historyReady?: boolean;
}

export interface AskAnswer {
  /** change: where to work (edit map); overview: the whole repo (repo map). */
  kind: "change" | "overview" | "flow" | "tests" | "cleanup" | "history";
  /** The engine's answer. */
  markdown: string;
  confidence: "high" | "medium" | "low";
  ai: {
    /** checked: an AI model read the code; otherwise engine-only. */
    status: "checked" | "limit" | "busy" | "off" | "error";
    notSure: boolean;
    summary: string;
    picks: {
      path: string;
      symbol: string | null;
      startLine: number;
      endLine: number;
      why: string;
    }[];
  };
  /** Send back with 👍/👎. */
  eventId?: string | null;
}

export interface PublicRepoSummary {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  scannedAt: string | null;
}

/** Repositories to try with one click on /github. */
export const POPULAR_REPOS = [
  { fullName: "pallets/flask", blurb: "Python web framework" },
  { fullName: "psf/requests", blurb: "HTTP for humans" },
  { fullName: "expressjs/express", blurb: "Node.js web framework" },
  { fullName: "fastapi/fastapi", blurb: "Modern Python APIs" },
  { fullName: "honojs/hono", blurb: "Web framework on web standards" },
  { fullName: "colinhacks/zod", blurb: "TypeScript schema validation" },
] as const;

/** Questions the Ask tab suggests: the kind the engine answers well. */
export const EXAMPLE_QUESTIONS = [
  "Give me its architecture",
  "Where is routing handled?",
  "Where would I add rate limiting?",
  "Where are errors handled?",
  "Where is configuration loaded?",
];

const PART = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * owner/name from whatever people paste: "owner/name", a github.com link
 * (with or without https, .git, /tree/main/...), or one of our own links.
 * Null when it isn't a repository.
 */
export function parseRepoInput(
  input: string,
): { owner: string; name: string } | null {
  let text = input.trim();
  if (!text) return null;
  text = text
    .replace(/^git@github\.com:/i, "")
    .replace(/^(https?:\/\/)?(www\.)?/i, "")
    .replace(/^github\.com\//i, "")
    .replace(/^asksynapse\.in\/github\//i, "");
  const [owner, rawName] = text.split(/[/?#]/);
  const name = (rawName ?? "").replace(/\.git$/i, "");
  if (!owner || !name || !PART.test(owner) || !PART.test(name)) return null;
  if (/^\.+$/.test(name)) return null;
  return { owner, name };
}

export const publicRepoPath = (owner: string, name: string) =>
  `/github/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

const base = (owner: string, name: string) =>
  `/public/github/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
const q = (path: string) => `?path=${encodeURIComponent(path)}`;

export const publicApi = {
  open: (o: string, n: string) =>
    api.post<PublicRepoState>(base(o, n), undefined, visitorHeaders()),
  status: (o: string, n: string) => api.get<PublicRepoState>(base(o, n)),
  overview: (o: string, n: string) =>
    api.get<ExploreOverview>(`${base(o, n)}/overview`),
  files: (o: string, n: string) =>
    api.get<ExploreFile[]>(`${base(o, n)}/files`),
  file: (o: string, n: string, path: string) =>
    api.get<FileStory>(`${base(o, n)}/file${q(path)}`),
  source: (o: string, n: string, path: string) =>
    api.get<Source>(`${base(o, n)}/source${q(path)}`),
  findings: (o: string, n: string) =>
    api.get<Finding[]>(`${base(o, n)}/findings`),
  map: (o: string, n: string) =>
    api.get<{ markdown: string }>(`${base(o, n)}/map`),
  ask: (o: string, n: string, question: string) =>
    api.get<AskAnswer>(
      `${base(o, n)}/ask?q=${encodeURIComponent(question)}`,
      visitorHeaders(),
    ),
  feedback: (o: string, n: string, eventId: string, vote: 1 | -1) =>
    api.post<void>(`${base(o, n)}/feedback`, { eventId, vote }),
};

export const publicKeys = {
  repo: (full: string) => ["public", full.toLowerCase()] as const,
  status: (full: string) => ["public", full.toLowerCase(), "status"] as const,
  part: (full: string, part: string, arg = "") =>
    ["public", full.toLowerCase(), part, arg] as const,
};

/* ------------------------------------------------------------------------ */
/* Reading the engine's answers                                              */
/* ------------------------------------------------------------------------ */

export interface EditMapSymbol {
  name: string;
  startLine: number | null;
  endLine: number | null;
  callers: { path: string; line: number }[];
}

export interface EditMap {
  files: { path: string; symbols: EditMapSymbol[] }[];
  pattern: {
    name: string;
    path: string;
    startLine: number;
    endLine: number;
  } | null;
  tests: string[];
  /** "Synapse scan abc123 of main, 2 h ago · up to date with main." */
  freshness: string | null;
}

/** Lines written for AI agents, not for people reading the page. */
const AGENT_LINE =
  /^(Open only|Make the change|Next:|Other Synapse tools|Trust it|Don't grep|Weak match|No files clearly match|.+ at [0-9a-f]{7,} · confidence:)/;

/** The answer without the instructions meant for coding agents. */
export function forPeople(markdown: string): string {
  return markdown
    .split("\n")
    .filter((line) => !AGENT_LINE.test(line.trim()))
    .join("\n")
    .trim();
}

const RANGE = /\sL(\d+)(?:[–-](\d+))?$/;

/**
 * The structured edit map from plan_change's markdown, so the page can show
 * cards. Null when the answer isn't an edit map (it's then shown as text).
 */
export function parseEditMap(markdown: string): EditMap | null {
  const map: EditMap = { files: [], pattern: null, tests: [], freshness: null };
  let section: "where" | "tests" | null = null;

  for (const raw of markdown.split("\n")) {
    const line = raw.trimEnd();
    const trimmed = line.trim();
    if (trimmed.startsWith("Synapse scan")) {
      map.freshness = trimmed;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      const heading = trimmed.slice(3);
      section = /^Where to change/i.test(heading)
        ? "where"
        : /^Tests/i.test(heading)
          ? "tests"
          : null;
      const pattern =
        /^Copy this pattern: (.+?) \((\S+) L(\d+)(?:[–-](\d+))?\)/.exec(
          heading,
        );
      if (pattern) {
        map.pattern = {
          name: pattern[1] ?? "",
          path: pattern[2] ?? "",
          startLine: Number(pattern[3]),
          endLine: Number(pattern[4] ?? pattern[3]),
        };
      }
      continue;
    }
    if (section === "where") {
      const file = /^\d+\.\s+(\S+)/.exec(trimmed);
      if (file) {
        map.files.push({ path: file[1] ?? "", symbols: [] });
        continue;
      }
      const current = map.files[map.files.length - 1];
      if (!current) continue;
      if (trimmed.startsWith("callers:")) {
        const last = current.symbols[current.symbols.length - 1];
        if (!last) continue;
        for (const ref of trimmed.slice(8).split(",")) {
          const m = /(\S+):(\d+)/.exec(ref.trim());
          if (m) last.callers.push({ path: m[1] ?? "", line: Number(m[2]) });
        }
        continue;
      }
      if (trimmed.startsWith("- ")) {
        const text = trimmed.slice(2);
        const range = RANGE.exec(text);
        current.symbols.push({
          name: range ? text.slice(0, range.index) : text,
          startLine: range ? Number(range[1]) : null,
          endLine: range ? Number(range[2] ?? range[1]) : null,
          callers: [],
        });
      }
      continue;
    }
    if (section === "tests" && trimmed.startsWith("- ")) {
      const text = trimmed.slice(2);
      // "e2e (only if …): a, b" → a, b
      const list = text.includes("):") ? (text.split("):")[1] ?? "") : text;
      for (const t of list.split(",")) if (t.trim()) map.tests.push(t.trim());
    }
  }
  return map.files.length ? map : null;
}
