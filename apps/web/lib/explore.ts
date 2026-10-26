import { api } from "./api";

export type ScanStatus =
  "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
export type FindingType = "DEAD_CODE" | "DUPLICATE" | "API_CALL";
export type Confidence = "HIGH" | "MEDIUM" | "LOW";

export interface Scan {
  id: string;
  repositoryId: string;
  status: ScanStatus;
  trigger: "MANUAL" | "WEBHOOK" | "SCHEDULED";
  branch: string | null;
  commitSha: string | null;
  stats: Record<string, number> | null;
  error: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ExploreOverview {
  scan: Scan | null;
  latest: Scan | null;
  findings: Partial<Record<FindingType, number>>;
  pullRequests: number;
  decisions: number;
  historySyncedAt: string | null;
  historySyncError: string | null;
  /** Code by language in the latest scan, largest first. */
  languages: { language: string; share: number; understood: boolean }[];
  /** Share of code the graph understands (TypeScript, JavaScript and Python today). */
  understoodShare: number;
}

/** "Python" from "python", "C#" from "csharp", etc. */
export function languageName(id: string): string {
  const names: Record<string, string> = {
    typescript: "TypeScript",
    javascript: "JavaScript",
    python: "Python",
    go: "Go",
    java: "Java",
    kotlin: "Kotlin",
    ruby: "Ruby",
    rust: "Rust",
    php: "PHP",
    csharp: "C#",
    cpp: "C++",
    c: "C",
    swift: "Swift",
    scala: "Scala",
    vue: "Vue",
    svelte: "Svelte",
    sql: "SQL",
    shell: "Shell",
  };
  return names[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * When most of a repository is in languages the graph doesn't parse yet,
 * the honest message to show; null when it's mostly in mapped languages.
 */
export function languageNotice(o: ExploreOverview): string | null {
  if (!o.scan || o.understoodShare >= 0.5) return null;
  const top = o.languages.find((l) => !l.understood);
  const main = top
    ? `mostly ${languageName(top.language)} (${Math.round(top.share * 100)}% of the code)`
    : "mostly in languages Synapse doesn't map yet";
  return `This repository is ${main}. Synapse maps TypeScript, JavaScript and Python today, so briefs and blast radius cover only ${Math.round(o.understoodShare * 100)}% of it. The why from pull requests and the PR bot still work. More languages are coming every week.`;
}

export interface ExploreFile {
  path: string;
  language: string;
  loc: number;
  symbols: number;
  findings: number;
}

export interface Finding {
  id: string;
  type: FindingType;
  confidence: Confidence;
  message: string;
  reason: string | null;
  path: string | null;
  line: number | null;
  symbol: string | null;
  similarity: number | null;
  relatedPath: string | null;
  relatedLine: number | null;
}

export interface FileStory {
  file: ExploreFile;
  symbols: {
    id: string;
    name: string;
    qualifiedName: string;
    kind: string;
    startLine: number;
    endLine: number;
    exported: boolean;
    usedBy: number;
    uses: number;
  }[];
  usedBy: {
    path: string;
    calls: { symbol: string; target: string; line: number; kind: string }[];
  }[];
  usedByPlaces: number;
  imports: string[];
  importedBy: string[];
  findings: Finding[];
  decisions: {
    id: string;
    summary: string;
    rationale: string | null;
    source: string;
    status: "CANDIDATE" | "CONFIRMED" | "REJECTED";
    startLine: number | null;
    endLine: number | null;
    pullRequest: number | null;
    url: string | null;
  }[];
  owners: { login: string; pullRequests: number }[];
  pullRequests: {
    number: number;
    title: string;
    state: "OPEN" | "CLOSED" | "MERGED";
    author: string | null;
    mergedAt: string | null;
    url: string | null;
    excerpt: string | null;
  }[];
}

export interface Source {
  path: string;
  commitSha: string | null;
  lines: string[];
}

const base = (workspaceId: string, repositoryId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/repositories/${encodeURIComponent(repositoryId)}`;

export const exploreApi = {
  overview: (w: string, r: string) =>
    api.get<ExploreOverview>(`${base(w, r)}/explore`),
  files: (w: string, r: string) =>
    api.get<ExploreFile[]>(`${base(w, r)}/explore/files`),
  file: (w: string, r: string, path: string) =>
    api.get<FileStory>(
      `${base(w, r)}/explore/file?path=${encodeURIComponent(path)}`,
    ),
  source: (w: string, r: string, path: string) =>
    api.get<Source>(
      `${base(w, r)}/explore/source?path=${encodeURIComponent(path)}`,
    ),
  findings: (w: string, r: string) =>
    api.get<Finding[]>(`${base(w, r)}/explore/findings`),
  scanNow: (w: string, r: string) => api.post<Scan>(`${base(w, r)}/scans`),
  syncHistory: (w: string, r: string) =>
    api.post<{ queued: boolean }>(`${base(w, r)}/history/sync`),
};

export const exploreKeys = {
  all: (r: string) => ["explore", r] as const,
  overview: (r: string) => ["explore", r, "overview"] as const,
  files: (r: string) => ["explore", r, "files"] as const,
  file: (r: string, path: string) => ["explore", r, "file", path] as const,
  findings: (r: string) => ["explore", r, "findings"] as const,
  source: (r: string, sha: string, path: string) =>
    ["explore", r, "source", sha, path] as const,
};

/** A scan that is still going: poll until it settles. */
export const isScanPending = (scan: Scan | null | undefined) =>
  scan?.status === "QUEUED" || scan?.status === "RUNNING";

export const FINDING_LABEL: Record<FindingType, string> = {
  DEAD_CODE: "Dead code",
  DUPLICATE: "Duplicates",
  API_CALL: "Wasteful calls",
};

/** Short, scannable titles for findings (the full message stays one click away). */
export function findingTitle(finding: Finding): string {
  if (finding.type === "DUPLICATE") {
    return finding.similarity === 1
      ? "Duplicate logic"
      : "Near-duplicate logic";
  }
  switch (finding.reason) {
    case "call_in_loop":
      return "Call inside a loop (N+1)";
    case "repeated_call":
      return "Same call made twice";
    case "unused":
      return "Never used";
    case "unused_export":
      return "Exported, never imported";
    case "unimported_file":
      return "File is never imported";
    case "only_used_in_tests":
    case "only_imported_by_tests":
      return "Only used by tests";
    case "unused_private_method":
      return "Private method never called";
    case "unused_public_method":
      return "No callers found";
    default:
      return FINDING_LABEL[finding.type];
  }
}
