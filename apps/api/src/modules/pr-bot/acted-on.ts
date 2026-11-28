import type { FlagKind, ReviewModel } from './pr-analysis';

/**
 * Acted-on tracking: every flag the PR bot shows is kept across pushes, and
 * each later push settles what the developer did about it. The acted-on rate
 * per kind is the one number that says whether a check is useful or noise.
 *
 * Two kinds of flag, settled differently:
 * - Fixable (a broken call, a removed function still used, a duplicate, a
 *   call in a loop, an unused export): acted on when the bot stops raising
 *   it after a push that changed something.
 * - "Look again" (fixed before, existing dead code): they can't go away,
 *   so acted on when a later push changes that file.
 * Flags still open when the PR merges or closes count as ignored.
 */
export type TrackedKind =
  'broken_call' | 'removed_used' | 'fixed_before' | FlagKind;

const FIXABLE = new Set<TrackedKind>([
  'broken_call',
  'removed_used',
  'duplicate',
  'n_plus_one',
  'unused_export',
]);

export interface RaisedFlag {
  kind: TrackedKind;
  /** Stable across pushes: line numbers move, so they are not part of it. */
  key: string;
  path: string;
  line: number | null;
}

/** The flags this comment shows, one per key. */
export function raisedFlags(
  model: Pick<ReviewModel, 'impact' | 'hotspots' | 'flags'>,
): RaisedFlag[] {
  const out = new Map<string, RaisedFlag>();
  const add = (f: RaisedFlag) => {
    if (!out.has(f.key)) out.set(f.key, f);
  };
  for (const g of model.impact) {
    if (g.removed && g.callers.length)
      add({
        kind: 'removed_used',
        key: `removed_used:${g.targetPath}#${g.target}`,
        path: g.targetPath,
        line: null,
      });
    for (const b of g.signature?.broken ?? [])
      add({
        kind: 'broken_call',
        key: `broken_call:${b.path}#${g.target}`,
        path: b.path,
        line: b.line,
      });
  }
  for (const h of model.hotspots)
    add({
      kind: 'fixed_before',
      key: `fixed_before:${h.path}`,
      path: h.path,
      line: null,
    });
  for (const f of model.flags)
    add({
      kind: f.kind,
      // Messages carry line numbers ("money.ts:8"): drop digits.
      key: `${f.kind}:${f.path}:${f.message.replace(/\d+/g, '#')}`,
      path: f.path,
      line: f.line ?? null,
    });
  return [...out.values()];
}

export interface OpenFlag {
  key: string;
  kind: string;
  path: string;
}

/**
 * Which open flags this push acted on. `touched` is the files changed since
 * the previous push (null when unknown, e.g. a force-push GitHub can't
 * compare). A fixable flag only counts as gone after a push that changed
 * files, so a skipped check never looks like a fix.
 */
export function settle(
  open: OpenFlag[],
  raised: RaisedFlag[],
  touched: Set<string> | null,
): Settled[] {
  if (touched && touched.size === 0) return [];
  const still = new Set(raised.map((r) => r.key));
  return open.flatMap((f): Settled[] => {
    if (FIXABLE.has(f.kind as TrackedKind))
      return still.has(f.key) ? [] : [{ key: f.key, reason: 'gone' }];
    return touched?.has(f.path) ? [{ key: f.key, reason: 'touched' }] : [];
  });
}

export interface Settled {
  key: string;
  reason: 'gone' | 'touched';
}

export interface ActedOnRate {
  kind: string;
  raised: number;
  acted: number;
  ignored: number;
  open: number;
  /** acted / (acted + ignored); null until one is settled. */
  actedRate: number | null;
}

export function actedOnRates(
  rows: {
    kind: string;
    outcome: 'OPEN' | 'ACTED' | 'IGNORED';
    count: number;
  }[],
): ActedOnRate[] {
  const byKind = new Map<string, ActedOnRate>();
  for (const r of rows) {
    const k = byKind.get(r.kind) ?? {
      kind: r.kind,
      raised: 0,
      acted: 0,
      ignored: 0,
      open: 0,
      actedRate: null,
    };
    k.raised += r.count;
    if (r.outcome === 'ACTED') k.acted += r.count;
    else if (r.outcome === 'IGNORED') k.ignored += r.count;
    else k.open += r.count;
    byKind.set(r.kind, k);
  }
  return [...byKind.values()]
    .map((k) => ({
      ...k,
      actedRate: k.acted + k.ignored ? k.acted / (k.acted + k.ignored) : null,
    }))
    .sort((a, b) => b.raised - a.raised);
}
