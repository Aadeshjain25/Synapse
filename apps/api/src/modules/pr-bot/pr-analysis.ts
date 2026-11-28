import type { LineRange } from '../history/patch';
import { renderXray } from './xray';

/**
 * Pure logic behind the PR bot: risk, split suggestions and the comment
 * itself. Everything here is deterministic and unit-tested; the service only
 * gathers facts (GitHub + the code graph) and hands them over.
 */

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface ChangedFile {
  path: string;
  /** Path before a rename (base side). */
  previousPath: string | null;
  status: string;
  additions: number;
  deletions: number;
  /** Lines touched on the base side (what existed before). */
  oldRanges: LineRange[];
}

export interface ImpactCaller {
  path: string;
  line: number;
  caller: string;
}

/** Code changed or removed by the PR, and who outside the PR depends on it. */
export interface ImpactGroup {
  target: string;
  targetPath: string;
  removed: boolean;
  /** Callers outside this PR. */
  callers: ImpactCaller[];
  /** Other files that call it and that this PR also changed (already updated). */
  updatedFiles?: number;
  /**
   * TS/JS only, when it could be checked: whether the PR changed how many
   * arguments it takes, and the calls outside the PR that no longer fit.
   */
  signature?: {
    changed: boolean;
    broken: BrokenCall[];
    /** Calls whose arguments were actually counted (the rest weren't read). */
    checked: number;
  };
}

export interface BrokenCall {
  path: string;
  line: number;
  /** e.g. "passes 2 arguments, now takes 3". */
  problem: string;
}

export interface WhyItem {
  path: string;
  startLine: number | null;
  endLine: number | null;
  summary: string;
  pullRequest: number | null;
  url: string | null;
  confirmed: boolean;
}

export type FlagKind =
  'duplicate' | 'n_plus_one' | 'unused_export' | 'existing_dead_code';

export interface Flag {
  kind: FlagKind;
  message: string;
  path: string;
  line?: number;
}

export interface Hotspot {
  path: string;
  fixes: number;
  reverts: number;
}

export interface Owner {
  login: string;
  pullRequests: number;
}

export interface Risk {
  level: RiskLevel;
  reasons: string[];
}

export interface SplitGroup {
  area: string;
  files: number;
  lines: number;
}

export interface ReviewModel {
  number: number;
  files: ChangedFile[];
  additions: number;
  deletions: number;
  impact: ImpactGroup[];
  dependentFiles: number;
  why: WhyItem[];
  flags: Flag[];
  hotspots: Hotspot[];
  owners: Owner[];
  tests: string[];
  risk: Risk;
  split: SplitGroup[] | null;
  exploreUrl: string | null;
  /** False when the repository has no successful scan yet. */
  scanned: boolean;
}

export const COMMENT_MARKER = '<!-- synapse:pr-review -->';

export function overlaps(
  ranges: LineRange[],
  start: number,
  end: number,
): boolean {
  return ranges.some((r) => r.start <= end && r.end >= start);
}

const SENSITIVE: [RegExp, string][] = [
  [
    /(^|\/)(auth|session|token|password|oauth|jwt|guards?)[^/]*(\/|\.|$)/i,
    'auth',
  ],
  [
    /(payment|billing|invoice|checkout|stripe|razorpay|subscription)/i,
    'payments',
  ],
  [/(^|\/)(migrations?)\/|schema\.prisma$|\.sql$/i, 'database schema'],
  [/(security|crypto|secret|permission|rbac|webhook)/i, 'security'],
  [/(^|\/)\.env|(^|\/)config\//i, 'configuration'],
];

/** Areas of the codebase where mistakes cost the most. */
export function sensitiveAreas(paths: string[]): string[] {
  const found = new Set<string>();
  for (const path of paths) {
    for (const [pattern, label] of SENSITIVE) {
      if (pattern.test(path)) found.add(label);
    }
  }
  return [...found];
}

export interface RiskInput {
  files: number;
  lines: number;
  dependentFiles: number;
  /** Removed code that something outside the PR still uses. */
  removedStillUsed: number;
  sensitive: string[];
  hotspots: Hotspot[];
  flags: Flag[];
}

/** A simple, explainable score. Every point comes with a reason a human can check. */
export function assessRisk(input: RiskInput): Risk {
  let score = 0;
  const reasons: string[] = [];

  if (input.lines > 800) score += 3;
  else if (input.lines > 300) score += 2;
  else if (input.lines > 100) score += 1;
  if (input.files > 25) score += 3;
  else if (input.files > 12) score += 2;
  else if (input.files > 5) score += 1;
  if (input.lines > 300 || input.files > 12) {
    reasons.push(
      `large change (${input.files} files, ${input.lines} lines): harder to review`,
    );
  }

  if (input.removedStillUsed > 0) {
    score += 4;
    reasons.push(
      `removes code that ${input.removedStillUsed} place${input.removedStillUsed === 1 ? '' : 's'} outside this PR still use${input.removedStillUsed === 1 ? 's' : ''}`,
    );
  }
  if (input.dependentFiles > 15) score += 3;
  else if (input.dependentFiles > 5) score += 2;
  else if (input.dependentFiles > 0) score += 1;
  if (input.dependentFiles > 5) {
    reasons.push(
      `${input.dependentFiles} other files depend on the changed code`,
    );
  }

  if (input.sensitive.length) {
    score += 2;
    reasons.push(`touches ${input.sensitive.join(', ')}`);
  }
  const hot = input.hotspots.filter((h) => h.reverts > 0 || h.fixes >= 2);
  if (hot.length) {
    score += 1;
    reasons.push(
      `${hot.length === 1 ? 'a file that has' : 'files that have'} needed fixes or reverts before`,
    );
  }
  const serious = input.flags.filter(
    (f) => f.kind === 'duplicate' || f.kind === 'n_plus_one',
  );
  if (serious.length) {
    score += 1;
    reasons.push(
      `${serious.length} possible duplicate${serious.length === 1 ? '' : 's'} or N+1 call${serious.length === 1 ? '' : 's'}`,
    );
  }

  const level: RiskLevel = score >= 7 ? 'HIGH' : score >= 3 ? 'MEDIUM' : 'LOW';
  if (!reasons.length) reasons.push('small, contained change');
  return { level, reasons };
}

/** "apps/api/src/modules/auth/x.ts" → "apps/api/modules/auth"; "src/lib/x.ts" → "src/lib". */
export function areaOf(path: string): string {
  const dirs = path.split('/').slice(0, -1);
  if (!dirs.length) return '(root)';
  const monorepo = dirs[0] === 'apps' || dirs[0] === 'packages';
  const meaningful = dirs.filter((d, i) => !(d === 'src' && i > 0));
  return meaningful.slice(0, monorepo ? 4 : 2).join('/') || '(root)';
}

const AREA_ORDER: RegExp[] = [
  /(prisma|migrations?|database|schema|db)\b/i,
  /(types|shared|common|lib|utils|core|config)\b/i,
  /(api|server|backend|modules|services)\b/i,
  /(web|app|client|frontend|components|pages|ui)\b/i,
];

/**
 * For big PRs: how the change could be split into smaller ones that are
 * easier to review. Groups files by area; data and shared code first.
 */
export function suggestSplit(files: ChangedFile[]): SplitGroup[] | null {
  const lines = files.reduce((n, f) => n + f.additions + f.deletions, 0);
  if (files.length <= 12 && lines <= 500) return null;
  const groups = new Map<string, SplitGroup>();
  for (const f of files) {
    const area = areaOf(f.path);
    const g = groups.get(area) ?? { area, files: 0, lines: 0 };
    g.files += 1;
    g.lines += f.additions + f.deletions;
    groups.set(area, g);
  }
  if (groups.size < 2) return null;
  const rank = (area: string) => {
    const i = AREA_ORDER.findIndex((re) => re.test(area));
    return i === -1 ? AREA_ORDER.length : i;
  };
  return [...groups.values()]
    .sort((a, b) => rank(a.area) - rank(b.area) || b.lines - a.lines)
    .slice(0, 6);
}

const s = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const code = (text: string) => `\`${text.replace(/`/g, "'")}\``;
const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const lines = (start: number | null, end: number | null) =>
  start ? (end && end !== start ? `L${start}–${end}` : `L${start}`) : '';

const RISK_LABEL: Record<RiskLevel, string> = {
  LOW: '🟢 Low',
  MEDIUM: '🟡 Medium',
  HIGH: '🔴 High',
};

/** The Markdown comment posted on the PR (edited in place on every push). */
export function renderComment(model: ReviewModel): string {
  const out: string[] = [
    COMMENT_MARKER,
    '### Synapse · context for this PR',
    '',
  ];

  if (!model.scanned) {
    out.push(
      'Synapse is still mapping this repository. Context will appear here on the next push once the first scan finishes.',
    );
    return out.join('\n');
  }

  out.push(
    `**Risk: ${RISK_LABEL[model.risk.level]}** · ${s(model.files.length, 'file')}, +${model.additions} −${model.deletions}` +
      (model.dependentFiles
        ? ` · ${s(model.dependentFiles, 'file')} depend on the changed code`
        : ''),
    '',
    ...model.risk.reasons.map((r) => `- ${r}`),
    '',
  );

  if (model.why.length) {
    out.push('#### Why this code is the way it is');
    for (const w of model.why) {
      const where =
        `${code(fileName(w.path))} ${lines(w.startLine, w.endLine)}`.trim();
      const source = w.pullRequest
        ? w.url
          ? ` ([#${w.pullRequest}](${w.url}))`
          : ` (#${w.pullRequest})`
        : '';
      out.push(
        `- ${where}: **${w.summary}**${source}${w.confirmed ? ' ✓' : ''}`,
      );
    }
    out.push('');
  }

  const xray = renderXray(model);
  if (xray) out.push('#### X-ray', xray, '');

  if (model.impact.length) {
    out.push('#### What this change can break');
    for (const g of model.impact.slice(0, 6)) {
      const callers = g.callers
        .slice(0, 3)
        .map((c) => `${code(fileName(c.path))}:${c.line}`)
        .join(', ');
      const more =
        g.callers.length > 3 ? ` and ${g.callers.length - 3} more` : '';
      out.push(
        `- ${g.removed ? '⚠️ removed ' : ''}${code(g.target)} is used by ${callers}${more}`,
      );
      for (const b of g.signature?.broken.slice(0, 3) ?? [])
        out.push(
          `  - 🔴 ${code(`${fileName(b.path)}:${b.line}`)} ${b.problem}`,
        );
    }
    if (model.impact.length > 6) {
      out.push(`- …and ${s(model.impact.length - 6, 'more changed symbol')}`);
    }
    out.push('');
  }

  if (model.flags.length) {
    out.push('#### Worth a look');
    for (const f of model.flags.slice(0, 8)) out.push(`- ${f.message}`);
    out.push('');
  }

  if (model.hotspots.length) {
    out.push('#### History of these files');
    for (const h of model.hotspots) {
      const parts = [
        h.fixes ? s(h.fixes, 'fix PR') : '',
        h.reverts ? s(h.reverts, 'revert') : '',
      ].filter(Boolean);
      out.push(`- ${code(fileName(h.path))}: ${parts.join(' and ')} before`);
    }
    out.push('');
  }

  if (model.tests.length) {
    out.push('#### Tests to run');
    out.push(model.tests.slice(0, 6).map(code).join(' · '));
    out.push('');
  }

  if (model.owners.length) {
    out.push(
      '#### Who knows this code',
      model.owners
        .map((o) => `**${o.login}** (${s(o.pullRequests, 'PR')})`)
        .join(' · ') + ' · no blame, just context',
      '',
    );
  }

  if (model.split) {
    out.push(
      '<details><summary>Big PR: one way to split it</summary>',
      '',
      ...model.split.map(
        (g, i) =>
          `${i + 1}. ${code(g.area)}: ${s(g.files, 'file')}, ${s(g.lines, 'line')}`,
      ),
      '',
      'Keep tests with the code they cover. Smaller PRs get better reviews.',
      '</details>',
      '',
    );
  }

  out.push(
    '---',
    `<sub>Synapse · updates on every push${model.exploreUrl ? ` · [open in Synapse](${model.exploreUrl})` : ''}</sub>`,
  );
  return out.join('\n');
}
