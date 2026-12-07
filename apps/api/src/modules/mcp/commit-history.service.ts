import { Injectable, Logger } from '@nestjs/common';

import { GithubApiError, GithubApiService } from '../github/github-api.service';
import type { BlameRange } from './decision-freshness';

export interface CommitInfo {
  sha: string;
  headline: string;
  body: string;
  date: string | null;
  author: string | null;
  pullRequest: number | null;
}

export interface BlameResult {
  repository: {
    object: {
      blame?: {
        ranges: {
          startingLine: number;
          endingLine: number;
          commit: {
            oid: string;
            messageHeadline: string;
            messageBody: string;
            committedDate: string;
            author: { name: string | null; user: { login: string } | null };
            associatedPullRequests: { nodes: { number: number }[] };
          };
        }[];
      };
    } | null;
  } | null;
}

interface RestCommit {
  sha: string;
  commit: {
    message: string;
    author: { name?: string; date?: string } | null;
  };
  author: { login?: string } | null;
}

export const BLAME_QUERY = `query($owner: String!, $name: String!, $sha: String!, $path: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: $sha) {
      ... on Commit {
        blame(path: $path) {
          ranges {
            startingLine
            endingLine
            commit {
              oid
              messageHeadline
              messageBody
              committedDate
              author { name user { login } }
              associatedPullRequests(first: 1) { nodes { number } }
            }
          }
        }
      }
    }
  }
}`;

/**
 * Commit messages for code that has no PR history (teams that push straight
 * to main, or history from before they used PRs). Read live from GitHub with
 * the installation token, never stored; failures return nothing so `why`
 * still answers from what Synapse knows.
 */
@Injectable()
export class CommitHistoryService {
  private readonly logger = new Logger(CommitHistoryService.name);

  constructor(private readonly github: GithubApiService) {}

  /** The commit that last changed `line` at `sha` (git blame). */
  async blameLine(
    installationId: string,
    owner: string,
    name: string,
    sha: string,
    path: string,
    line: number,
  ): Promise<CommitInfo | null> {
    try {
      const data = await this.github.graphqlForInstallation<BlameResult>(
        installationId,
        BLAME_QUERY,
        { owner, name, sha, path },
      );
      const range = data.repository?.object?.blame?.ranges.find(
        (r) => r.startingLine <= line && r.endingLine >= line,
      );
      if (!range) return null;
      const c = range.commit;
      const { headline, body } = joinCutHeadline(
        c.messageHeadline,
        c.messageBody,
      );
      return {
        sha: c.oid,
        headline,
        body,
        date: c.committedDate,
        author: c.author.user?.login ?? c.author.name,
        pullRequest: c.associatedPullRequests.nodes[0]?.number ?? null,
      };
    } catch (error) {
      if (!(error instanceof GithubApiError)) throw error;
      this.logger.warn(
        `blame ${owner}/${name}:${path} failed: ${error.message}`,
      );
      return null;
    }
  }

  /**
   * Every blame range of `path` at `sha` (one GraphQL call): which commit
   * last wrote each block of lines. Empty on any GitHub error.
   */
  async blameRanges(
    installationId: string,
    owner: string,
    name: string,
    sha: string,
    path: string,
  ): Promise<BlameRange[]> {
    try {
      const data = await this.github.graphqlForInstallation<BlameResult>(
        installationId,
        BLAME_QUERY,
        { owner, name, sha, path },
      );
      return (data.repository?.object?.blame?.ranges ?? []).map((r) => ({
        startLine: r.startingLine,
        endLine: r.endingLine,
        sha: r.commit.oid,
        title: joinCutHeadline(r.commit.messageHeadline, r.commit.messageBody)
          .headline,
        pullRequest: r.commit.associatedPullRequests.nodes[0]?.number ?? null,
        at: r.commit.committedDate ? new Date(r.commit.committedDate) : null,
      }));
    } catch (error) {
      // Freshness is a bonus: never let it break `why`.
      this.logger.warn(
        `blame ${owner}/${name}:${path} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }

  /** The latest commits that changed `path` up to `sha`, merge commits skipped. */
  async fileCommits(
    installationId: string,
    owner: string,
    name: string,
    sha: string,
    path: string,
    limit = 5,
  ): Promise<CommitInfo[]> {
    const encoded = encodeURIComponent(path);
    try {
      const commits = await this.github.getForInstallation<RestCommit[]>(
        installationId,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?path=${encoded}&sha=${sha}&per_page=${limit * 2}`,
      );
      return commits
        .filter((c) => !/^Merge (pull request|branch)\b/.test(c.commit.message))
        .slice(0, limit)
        .map((c) => {
          const [headline, ...rest] = c.commit.message.split('\n');
          return {
            sha: c.sha,
            headline: headline.trim(),
            body: rest.join('\n').trim(),
            date: c.commit.author?.date ?? null,
            author: c.author?.login ?? c.commit.author?.name ?? null,
            pullRequest: null,
          };
        });
    } catch (error) {
      if (!(error instanceof GithubApiError)) throw error;
      this.logger.warn(
        `commits ${owner}/${name}:${path} failed: ${error.message}`,
      );
      return [];
    }
  }
}

/**
 * GitHub's GraphQL cuts long commit titles at ~72 characters: "…rotating
 * refresh tok…" + body "…ens (Part 3)\n…". Put the title back together.
 */
export function joinCutHeadline(
  headline: string,
  body: string,
): { headline: string; body: string } {
  if (!headline.endsWith('…') || !body.startsWith('…'))
    return { headline, body };
  const [rest, ...more] = body.slice(1).split('\n');
  return {
    headline: `${headline.slice(0, -1)}${rest}`.trim(),
    body: more.join('\n').trim(),
  };
}

/** "a1b2c3d 2026-03-01 riya: Rotate refresh tokens (PR #12)" + body excerpt. */
export function formatCommit(c: CommitInfo): string[] {
  const head = `- ${c.sha.slice(0, 7)} ${c.date?.slice(0, 10) ?? ''} ${c.author ?? 'unknown'}: ${c.headline}${c.pullRequest ? ` (PR #${c.pullRequest})` : ''}`;
  const body = c.body
    .split('\n')
    .filter(
      (l) =>
        l.trim() && !/^(Co-Authored-By|Signed-off-by|Claude-Session):/i.test(l),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return body ? [head, `  ${clipText(body, 500)}`] : [head];
}

/**
 * Shortens text to about `max` characters at a sentence end (or failing
 * that a word), so an answer never stops mid-sentence without saying so.
 */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentence = Math.max(
    cut.lastIndexOf('. '),
    cut.lastIndexOf('! '),
    cut.lastIndexOf('? '),
  );
  if (sentence >= max * 0.5) return `${cut.slice(0, sentence + 1)} …`;
  const word = cut.lastIndexOf(' ');
  return `${cut.slice(0, word > 0 ? word : max)} …`;
}
