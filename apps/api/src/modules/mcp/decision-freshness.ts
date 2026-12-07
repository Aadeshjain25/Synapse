/**
 * Is a recorded decision still current? Git blame on the decision's lines
 * today tells us which commits last wrote them. If some were written by a
 * later change (not the decision's own PR), the decision may be outdated:
 * the agent is told to check it still holds instead of trusting it blindly.
 */

/** One blame range at the scanned commit. */
export interface BlameRange {
  startLine: number;
  endLine: number;
  sha: string;
  title: string;
  pullRequest: number | null;
  at: Date | null;
}

export interface DecisionLines {
  pullRequest: number | null;
  decidedAt: Date | null;
  startLine: number;
  endLine: number;
}

export interface LaterChange {
  sha: string;
  title: string;
  pullRequest: number | null;
  at: Date | null;
}

/** Changes within a day of the decision are its own follow-ups, not news. */
const GRACE_MS = 24 * 3600 * 1000;

/**
 * Commits that last wrote any of the decision's lines and came after it,
 * newest first, at most `max`. Empty: the lines are as the decision left them
 * (or we can't tell, e.g. no dates).
 */
export function laterChanges(
  decision: DecisionLines,
  ranges: BlameRange[],
  max = 2,
): LaterChange[] {
  if (!decision.decidedAt) return [];
  const after = decision.decidedAt.getTime() + GRACE_MS;
  const seen = new Map<string, LaterChange>();
  for (const r of ranges) {
    if (r.endLine < decision.startLine || r.startLine > decision.endLine)
      continue;
    if (decision.pullRequest && r.pullRequest === decision.pullRequest)
      continue;
    if (!r.at || r.at.getTime() <= after) continue;
    if (!seen.has(r.sha))
      seen.set(r.sha, {
        sha: r.sha,
        title: r.title,
        pullRequest: r.pullRequest,
        at: r.at,
      });
  }
  return [...seen.values()]
    .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))
    .slice(0, max);
}

/** "Mar 2026" (UTC). */
export function monthYear(d: Date | null | undefined): string | null {
  return d
    ? d.toLocaleDateString('en-GB', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : null;
}

/** "⚠ Changed after this decision: PR #512 "…" (Nov 2026). Check it still holds." */
export function staleNote(changes: LaterChange[]): string | null {
  if (!changes.length) return null;
  const list = changes
    .map((c) => {
      const ref = c.pullRequest ? `PR #${c.pullRequest}` : c.sha.slice(0, 7);
      const when = monthYear(c.at);
      return `${ref} "${c.title.slice(0, 80)}"${when ? ` (${when})` : ''}`;
    })
    .join('; ');
  return `⚠ These lines changed after this decision: ${list}. Check the decision still holds before relying on it.`;
}
