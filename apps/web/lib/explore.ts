import { api } from "./api";

export type ScanStatus =
  | "QUEUED"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";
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
    symbol: string;
    path: string;
    line: number;
    kind: string;
    target: string;
  }[];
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
  }[];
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
};

/** A scan that is still going: poll until it settles. */
export const isScanPending = (scan: Scan | null | undefined) =>
  scan?.status === "QUEUED" || scan?.status === "RUNNING";

export const FINDING_LABEL: Record<FindingType, string> = {
  DEAD_CODE: "Dead code",
  DUPLICATE: "Duplicates",
  API_CALL: "Wasteful calls",
};
