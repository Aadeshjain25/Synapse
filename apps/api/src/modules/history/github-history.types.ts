/** The parts of GitHub's REST responses the history miner reads. */
export interface GhUser {
  login: string;
}

export interface GhPull {
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  user: GhUser | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  merged_at: string | null;
  merge_commit_sha: string | null;
  head: { sha: string };
  base: { ref: string };
}

export interface GhPullFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  /** Unified diff hunks; absent for binary or very large files. */
  patch?: string;
}

export interface GhReviewComment {
  id: number;
  path: string;
  line: number | null;
  original_line: number | null;
  body: string;
  user: GhUser | null;
  created_at: string;
  html_url: string;
}

export interface GhIssueComment {
  id: number;
  body: string | null;
  user: GhUser | null;
  created_at: string;
}

export interface GhCommit {
  sha: string;
  author: GhUser | null;
  commit: { message: string; author: { name: string; date: string } | null };
  parents?: { sha: string }[];
}

/** GET /repos/{owner}/{repo}/commits/{sha}: one commit with its files. */
export interface GhCommitDetail extends GhCommit {
  files?: { filename: string }[];
}

export interface GhIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url: string;
  pull_request?: unknown;
}
