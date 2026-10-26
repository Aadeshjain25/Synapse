/**
 * How current an answer is. Every MCP answer ends with one line saying which
 * scan it came from and whether the code has moved on since, so an agent
 * never trusts stale line numbers without knowing it.
 */

export type Freshness =
  /** The scan is the commit the agent (or the default branch) is on. */
  | { kind: 'current'; against: 'head' | 'branch' }
  /** Commits landed since the scan; `changed` files are read fresh. */
  | {
      kind: 'behind';
      against: 'head' | 'branch';
      commits: number;
      changed: string[];
      rescanQueued: boolean;
    }
  /**
   * The agent's HEAD is older than the scan: teammates' commits landed on the
   * scanned branch and the agent hasn't pulled. `changed` files are read at
   * the agent's HEAD, but the map comes from the newer scan.
   */
  | { kind: 'head-behind'; commits: number; changed: string[] }
  /** Both moved: the agent has commits the scan lacks and vice versa. */
  | { kind: 'diverged'; ahead: number; behind: number; changed: string[] }
  /** The agent's commit isn't on GitHub (unpushed, or patches applied locally). */
  | { kind: 'unknown-head' }
  /** Couldn't check (no GitHub access right now). */
  | { kind: 'unchecked' };

export function age(from: Date, now: Date): string {
  const minutes = Math.max(
    0,
    Math.round((now.getTime() - from.getTime()) / 60_000),
  );
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const MAX_LISTED = 8;

export function freshnessNote(input: {
  sha: string | null;
  branch: string;
  scannedAt: Date | null;
  now: Date;
  freshness: Freshness;
  /** Whether the answer quoted code (false for repo_map, tests_for…). */
  quoted?: boolean;
}): string {
  const sha = input.sha ? input.sha.slice(0, 7) : 'latest';
  const when = input.scannedAt ? `, ${age(input.scannedAt, input.now)}` : '';
  const base = `Synapse scan ${sha} of ${input.branch}${when}`;
  const f = input.freshness;
  switch (f.kind) {
    case 'current':
      return `${base} · up to date with ${f.against === 'head' ? 'your HEAD' : input.branch}.`;
    case 'behind': {
      const target = f.against === 'head' ? 'your HEAD' : input.branch;
      const listed = f.changed.slice(0, MAX_LISTED).join(', ');
      const more =
        f.changed.length > MAX_LISTED
          ? ` (+${f.changed.length - MAX_LISTED} more)`
          : '';
      return [
        `⚠ ${base} is ${f.commits} commit${f.commits === 1 ? '' : 's'} behind ${target}.`,
        f.changed.length
          ? input.quoted === false
            ? `Changed since: ${listed}${more}. Re-check line numbers in those files before editing.`
            : `Changed since: ${listed}${more}. Code quoted from those files above is read at ${target}; re-check other line numbers in them before editing.`
          : input.quoted === false
            ? ''
            : 'No mapped files changed since, so line numbers above still hold.',
        f.rescanQueued ? 'A rescan is queued.' : '',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'head-behind':
    case 'diverged': {
      const listed = f.changed.slice(0, MAX_LISTED).join(', ');
      const more =
        f.changed.length > MAX_LISTED
          ? ` (+${f.changed.length - MAX_LISTED} more)`
          : '';
      const behind = f.kind === 'head-behind' ? f.commits : f.behind;
      const plural = (n: number) => `${n} commit${n === 1 ? '' : 's'}`;
      const head =
        f.kind === 'head-behind'
          ? `⚠ Your HEAD is ${plural(behind)} behind ${input.branch} (${base}): teammates' changes you haven't pulled.`
          : `⚠ Your HEAD and ${input.branch} have both moved (${base}): you have ${plural(f.ahead)} it doesn't, and it has ${plural(behind)} you haven't pulled.`;
      return [
        head,
        f.changed.length
          ? input.quoted === false
            ? `Changed: ${listed}${more}.`
            : `Changed: ${listed}${more}. Code quoted from those files above is read at your HEAD, but the map comes from ${input.branch}.`
          : '',
        `Ask the user before running \`git pull\` (it changes their files), then re-check line numbers in those files before editing.`,
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'unknown-head':
      return `⚠ ${base}. Your HEAD isn't on GitHub (unpushed commits or locally applied patches), so answers are from ${input.branch}. If your code differs from it, pass \`git diff origin/${input.branch}\` to check_change.`;
    case 'unchecked':
      return `${base}.`;
  }
}
