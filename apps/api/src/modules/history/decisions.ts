import { DecisionSource } from '@prisma/client';

import type { GhPullFile, GhReviewComment } from './github-history.types';
import { parseHunkRanges, span } from './patch';

export interface DecisionLinkDraft {
  path: string;
  startLine: number | null;
  endLine: number | null;
}

export interface DecisionDraft {
  source: DecisionSource;
  summary: string;
  rationale: string;
  /** GitHub id of the review comment it came from (REVIEW_COMMENT only). */
  githubCommentId?: string;
  sourceUrl: string;
  links: DecisionLinkDraft[];
}

export interface PullForDecisions {
  number: number;
  title: string;
  body: string | null;
  htmlUrl: string;
  merged: boolean;
  revertsNumber: number | null;
}

/** Words people use when they explain a choice. */
const RATIONALE =
  /\b(because|since|so that|in order to|to avoid|to prevent|to keep|instead of|rather than|trade-?offs?|decided|we chose|chose to|the reason|otherwise|caused|due to|workaround|why)\b/i;

const WHY_HEADING =
  /^#{1,6}\s*(why|motivation|context|reason(?:ing)?|background|problem|rationale|what and why|decision)\b.*$/im;

const NOISY_FILE =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb|Cargo\.lock|poetry\.lock)$|\.snap$|\.min\.(js|css)$|(^|\/)(dist|build|generated)\//;

/** Big PRs touch many files; every changed source file gets the link (bounded). */
const MAX_LINKS = 200;
const MAX_RATIONALE = 1200;

/**
 * Candidate decisions from one pull request. Deterministic text rules (no
 * LLM): the PR's "Why/Context" section or sentences that explain a choice,
 * reverts and their reason, and review comments that argue for something on
 * a specific line. Humans confirm them later; candidates are never presented
 * as fact.
 */
export function extractDecisions(
  pull: PullForDecisions,
  files: GhPullFile[],
  reviewComments: GhReviewComment[],
): DecisionDraft[] {
  const drafts: DecisionDraft[] = [];
  if (!pull.merged) return drafts;
  const links = fileLinks(files);
  const body = cleanBody(pull.body);

  const revert = /^Revert\s+"(.+)"\s*$/i.exec(pull.title.trim());
  if (revert || pull.revertsNumber) {
    const reason = body
      .split('\n')
      .filter(
        (l) =>
          !/^this reverts (commit|#)/i.test(l.trim()) &&
          !/^reverts\s+\S+#\d+/i.test(l.trim()),
      )
      .join('\n')
      .trim();
    drafts.push({
      source: DecisionSource.REVERT,
      summary: `Reverted: ${revert ? revert[1] : cleanTitle(pull.title)}`.slice(
        0,
        300,
      ),
      rationale: clip(
        reason ||
          `Reverted in #${pull.number}${pull.revertsNumber ? ` (undoes #${pull.revertsNumber})` : ''}.`,
      ),
      sourceUrl: pull.htmlUrl,
      links,
    });
  } else {
    const rationale = whySection(body) ?? rationaleSentences(body);
    if (rationale) {
      drafts.push({
        source: DecisionSource.PULL_REQUEST,
        summary: cleanTitle(pull.title).slice(0, 300),
        rationale: clip(rationale),
        sourceUrl: pull.htmlUrl,
        links,
      });
    }
  }

  for (const comment of reviewComments) {
    const text = comment.body?.trim() ?? '';
    const line = comment.line ?? comment.original_line;
    if (!comment.path || !line || text.length < 40) continue;
    if (comment.user?.login.endsWith('[bot]')) continue;
    if (text.startsWith('```suggestion') || !RATIONALE.test(text)) continue;
    drafts.push({
      source: DecisionSource.REVIEW_COMMENT,
      summary: firstSentence(text).slice(0, 300),
      rationale: clip(text),
      githubCommentId: String(comment.id),
      sourceUrl: comment.html_url,
      links: [{ path: comment.path, startLine: line, endLine: line }],
    });
  }
  return drafts;
}

/** "feat(api): add retry" → "Add retry" */
export function cleanTitle(title: string): string {
  const stripped =
    title.replace(/^\s*\w+(\([^)]*\))?!?:\s*/, '').trim() || title.trim();
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/** Removes HTML comments, template checkboxes and blank noise. */
export function cleanBody(body: string | null): string {
  return (body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((l) => !/^\s*[-*]\s*\[[ xX]\]/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function whySection(body: string): string | null {
  const match = WHY_HEADING.exec(body);
  if (!match) return null;
  const rest = body.slice(match.index + match[0].length);
  const next = rest.search(/^#{1,6}\s/m);
  const text = (next === -1 ? rest : rest.slice(0, next)).trim();
  return text.length >= 15 ? text : null;
}

function rationaleSentences(body: string): string | null {
  const sentences = body
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20 && RATIONALE.test(s));
  return sentences.length ? sentences.slice(0, 3).join(' ') : null;
}

function fileLinks(files: GhPullFile[]): DecisionLinkDraft[] {
  return files
    .filter((f) => !NOISY_FILE.test(f.filename) && f.status !== 'removed')
    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions))
    .slice(0, MAX_LINKS)
    .map((f) => {
      const range = span(parseHunkRanges(f.patch));
      return {
        path: f.filename,
        startLine: range?.start ?? null,
        endLine: range?.end ?? null,
      };
    });
}

function firstSentence(text: string): string {
  const line = text.split('\n').find((l) => l.trim()) ?? text;
  const match = /^(.+?[.!?])(\s|$)/.exec(line.trim());
  return (match ? match[1] : line).trim();
}

function clip(text: string): string {
  return text.length > MAX_RATIONALE
    ? `${text.slice(0, MAX_RATIONALE - 1)}…`
    : text;
}

/** "Fixes #12, closes acme/app#40" → [12, 40] (same repository only). */
export function linkedIssueNumbers(text: string, fullName: string): number[] {
  const numbers = new Set<number>();
  const pattern =
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match[1] && match[1].toLowerCase() !== fullName.toLowerCase()) continue;
    numbers.add(Number(match[2]));
  }
  return [...numbers];
}

/** Revert PRs: 'Reverts acme/app#123' or 'This reverts #123'. */
export function revertedNumber(
  title: string,
  body: string | null,
): number | null {
  const text = `${title}\n${body ?? ''}`;
  const match = /\breverts?\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/i.exec(text);
  return match ? Number(match[1]) : null;
}
