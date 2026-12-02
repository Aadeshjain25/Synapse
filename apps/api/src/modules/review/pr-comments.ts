import { createHash } from 'node:crypto';

import type { ReviewFinding, Severity } from './types';

/** Hidden marker at the end of every inline comment Synapse posts. */
export const FINDING_MARKER = /<!-- synapse:finding key=([\w:.-]+) -->/;

const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Stable identity of a finding across pushes: file + the quoted code + the
 * gist of the issue. Not the line number, which moves when code is added
 * above it.
 */
export function findingKey(
  f: Pick<ReviewFinding, 'file' | 'quote' | 'issue' | 'origin'>,
): string {
  const gist = (squash(f.issue).match(/[a-z_]{4,}/g) ?? [])
    .slice(0, 8)
    .join(' ');
  const hash = createHash('sha1')
    .update(`${f.file}\n${squash(f.quote)}\n${f.origin}\n${gist}`)
    .digest('hex')
    .slice(0, 16);
  return `ai:${hash}`;
}

export function keyOfComment(body: string | null | undefined): string | null {
  return body ? (FINDING_MARKER.exec(body)?.[1] ?? null) : null;
}

const SEVERITY_LABEL: Record<Severity, string> = {
  high: '🔴 High',
  medium: '🟠 Medium',
  low: '🟡 Low',
};

/** Suggestion blocks only for short fixes GitHub can apply in one click. */
export const MAX_SUGGESTION_LINES = 3;

export function renderInlineComment(
  f: ReviewFinding,
  key = findingKey(f),
): string {
  const out = [`**${SEVERITY_LABEL[f.severity]}** · ${f.issue.trim()}`];
  const suggestion = f.suggestion?.replace(/\r/g, '').replace(/\n+$/, '');
  if (
    suggestion &&
    suggestion.split('\n').length <= MAX_SUGGESTION_LINES &&
    !suggestion.includes('```')
  )
    out.push('', '```suggestion', suggestion, '```');
  out.push(
    '',
    '<sub>Synapse review · react 👍 if useful, 👎 if not (Synapse stops flagging this kind of thing here).</sub>',
    `<!-- synapse:finding key=${key} -->`,
  );
  return out.join('\n');
}

export interface PrFileStat {
  filename: string;
  additions: number;
  deletions: number;
}

/** One line on what the PR changes, by top-level area. */
export function whatChanged(files: PrFileStat[]): string {
  if (!files.length) return 'No file changes.';
  const areas = new Map<string, number>();
  for (const f of files) {
    const parts = f.filename.split('/');
    const area =
      parts.length > 2
        ? parts.slice(0, 2).join('/')
        : parts.length === 2
          ? parts[0]
          : '(root)';
    areas.set(area, (areas.get(area) ?? 0) + f.additions + f.deletions + 1);
  }
  const top = [...areas.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([a]) => `\`${a}\``);
  const add = files.reduce((s, f) => s + f.additions, 0);
  const del = files.reduce((s, f) => s + f.deletions, 0);
  return `${files.length} file${files.length === 1 ? '' : 's'} (+${add} −${del}), mostly in ${top.join(', ')}${areas.size > 3 ? ` and ${areas.size - 3} more area${areas.size - 3 === 1 ? '' : 's'}` : ''}.`;
}

export interface AiSection {
  whatChanged: string;
  /** Findings open on the PR after this review (new + still raised). */
  findings: ReviewFinding[];
  newCount: number;
  fixedCount: number;
  /** Why the AI review didn't run (trivial PR, plan limit, cap, config). */
  skipped?: string;
  /** .synapse.yml problems to show the team. */
  configErrors?: string[];
}

/** The AI review block appended to the PR bot's top comment. */
export function renderAiSection(s: AiSection): string {
  const out = [
    '#### Synapse review',
    '',
    `**What changed:** ${s.whatChanged}`,
    '',
  ];
  if (s.skipped) {
    out.push(`AI review skipped: ${s.skipped}.`);
  } else if (!s.findings.length) {
    out.push(
      s.fixedCount
        ? `No open issues. ${s.fixedCount} earlier finding${s.fixedCount === 1 ? ' was' : 's were'} fixed. ✅`
        : 'No issues found in the changed code.',
    );
  } else {
    const head =
      `${s.findings.length} issue${s.findings.length === 1 ? '' : 's'} to look at` +
      (s.newCount < s.findings.length
        ? ` (${s.newCount} new in this push)`
        : '') +
      (s.fixedCount ? `; ${s.fixedCount} fixed since the last review` : '') +
      ' (inline comments on the lines):';
    out.push(head);
    for (const f of s.findings)
      out.push(
        `- ${SEVERITY_LABEL[f.severity]} \`${f.file}:${f.line}\` ${f.issue.split(/(?<=[.!?])\s/)[0].slice(0, 160)}`,
      );
  }
  if (s.configErrors?.length)
    out.push(
      '',
      `<sub>.synapse.yml: ${s.configErrors.slice(0, 3).join('; ')}</sub>`,
    );
  return out.join('\n');
}
