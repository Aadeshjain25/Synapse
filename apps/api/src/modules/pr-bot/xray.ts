import type { ImpactGroup, ReviewModel } from './pr-analysis';

/**
 * The PR X-ray: what changed and what it breaks, as a Mermaid flowchart
 * that GitHub draws inside the comment (no image server).
 *
 * Small on purpose: code-graph pictures fail when they become hairballs,
 * and a box on every caller of every edited function is noise (most edits
 * don't change how a function is called). The picture appears only when
 * something is red, so an X-ray on a PR always means "look at this"; then
 * a changed function is drawn when there is something to see:
 *   removed, but still used               → red box per file still using it
 *   signature changed, a call no longer fits → red box per broken call
 *   signature changed, every call fits    → one green "all N calls fit"
 *   its file needed bug fixes before      → orange, "re-read it"
 * Left to right: change → what it affects.
 */
export const XRAY_LIMITS = {
  /** Changed functions drawn. */
  targets: 4,
  /** Red boxes per function before "+N more". */
  perTarget: 3,
  /** Past bug fixes in a file before its function is marked risky. */
  hotspotFixes: 2,
};

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Mermaid labels: quotes and angle brackets would end or break the label. */
const label = (...lines: string[]) =>
  `"${lines
    .map((l) =>
      l.replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;'),
    )
    .join('<br/>')}"`;

const CLASSES = [
  // Readable in GitHub's light and dark themes: light fills, dark text.
  'classDef changed fill:#dbeafe,stroke:#2563eb,color:#1e3a8a',
  'classDef risky fill:#ffedd5,stroke:#ea580c,color:#7c2d12',
  'classDef broken fill:#fee2e2,stroke:#dc2626,color:#7f1d1d',
  'classDef ok fill:#dcfce7,stroke:#16a34a,color:#14532d',
];

type Kind = 'removed' | 'broken' | 'fits' | 'risky';

function kindOf(g: ImpactGroup, pastFixes: number): Kind | null {
  if (g.removed && g.callers.length) return 'removed';
  if (g.signature?.broken.length) return 'broken';
  if (pastFixes >= XRAY_LIMITS.hotspotFixes) return 'risky';
  if (g.signature?.changed) return 'fits';
  return null;
}

const RANK: Record<Kind, number> = { removed: 0, broken: 1, risky: 2, fits: 3 };

export function renderXray(
  model: Pick<ReviewModel, 'impact' | 'hotspots'>,
): string | null {
  const fixes = new Map(
    model.hotspots.map((h) => [h.path, h.fixes + h.reverts]),
  );
  const drawn = model.impact
    .map((g) => {
      const past = fixes.get(g.targetPath) ?? 0;
      return { g, past, kind: kindOf(g, past) };
    })
    .filter((d): d is typeof d & { kind: Kind } => d.kind !== null)
    .sort((a, b) => RANK[a.kind] - RANK[b.kind])
    .slice(0, XRAY_LIMITS.targets);
  // Orange or green alone is a badge, not a picture: the comment's text says it.
  if (!drawn.some((d) => d.kind === 'removed' || d.kind === 'broken'))
    return null;

  const out = ['```mermaid', 'flowchart LR'];
  drawn.forEach(({ g, past, kind }, i) => {
    const t = `t${i}`;
    const what =
      kind === 'removed'
        ? 'removed'
        : g.signature?.changed
          ? 'signature changed'
          : 'changed';
    out.push(
      `  ${t}[${label(
        g.target,
        `${fileName(g.targetPath)} · ${what}`,
        ...(past >= XRAY_LIMITS.hotspotFixes
          ? [`fixed ${past}x before · re-read it`]
          : []),
      )}]:::${kind === 'risky' ? 'risky' : 'changed'}`,
    );

    // Red: one box per problem, at most `perTarget`, then "+N more".
    const problems =
      kind === 'removed'
        ? [...new Map(g.callers.map((c) => [c.path, c])).values()].map(
            (c) => [`${fileName(c.path)}:${c.line}`, 'still uses it'] as const,
          )
        : (g.signature?.broken ?? []).map(
            (b) => [`${fileName(b.path)}:${b.line}`, b.problem] as const,
          );
    problems.slice(0, XRAY_LIMITS.perTarget).forEach(([at, why], k) => {
      out.push(
        `  ${t}b${k}[${label(at, why)}]:::broken`,
        `  ${t} --> ${t}b${k}`,
      );
    });
    const more = problems.length - XRAY_LIMITS.perTarget;
    if (more > 0)
      out.push(
        `  ${t}m[${label(`+${more} more`)}]:::broken`,
        `  ${t} --> ${t}m`,
      );

    // Green: what is fine, folded into one box.
    if (kind !== 'removed') {
      const fine = g.signature?.changed
        ? g.signature.checked - g.signature.broken.length
        : 0;
      const updated = g.updatedFiles ?? 0;
      const parts = [
        fine > 0 ? `${plural(fine, 'call')} outside the PR still fit` : '',
        updated > 0 ? `${plural(updated, 'file')} updated in this PR` : '',
      ].filter(Boolean);
      if (parts.length)
        out.push(`  ${t}ok[${label(...parts)}]:::ok`, `  ${t} --> ${t}ok`);
    }
  });
  out.push(...CLASSES.map((c) => `  ${c}`), '```');
  return out.join('\n');
}
