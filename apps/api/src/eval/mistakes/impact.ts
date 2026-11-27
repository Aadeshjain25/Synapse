import { isTestPath } from '../../modules/scans/pipeline/cleanup/paths';
import type { Snapshot } from '../engine';

/**
 * What a "done-check" would flag after a change: files outside the change
 * that are likely to need an update too. Baseline signals only, from the code
 * graph and git history; no LLM.
 */
export interface Flag {
  path: string;
  score: number;
  reasons: string[];
}

export interface ChangeInput {
  /** Old line numbers touched, per changed file (from the diff). */
  touched: Map<string, number[]>;
  /** Past commits (before the change), with the files each one changed. */
  history: { paths: string[] }[];
}

/** Symbols whose line range overlaps the touched lines, innermost first. */
export function touchedSymbols(snap: Snapshot, touched: Map<string, number[]>) {
  const idByPath = new Map(snap.files.map((f) => [f.path, f.id]));
  const hits: { id: string; name: string; path: string; inner: boolean }[] = [];
  for (const [path, lines] of touched) {
    const fileId = idByPath.get(path);
    if (!fileId) continue;
    const inFile = snap.symbols.filter((s) => s.fileId === fileId);
    const over = inFile.filter((s) =>
      lines.some((l) => l >= s.startLine && l <= s.endLine),
    );
    for (const s of over) {
      const inner = !over.some(
        (o) =>
          o.id !== s.id && o.startLine >= s.startLine && o.endLine <= s.endLine,
      );
      hits.push({ id: s.id, name: s.name, path, inner });
    }
  }
  return hits;
}

export function impactOf(snap: Snapshot, change: ChangeInput): Flag[] {
  const changed = new Set(change.touched.keys());
  const flags = new Map<string, Flag>();
  const add = (path: string, score: number, reason: string) => {
    if (changed.has(path) || isTestPath(path)) return;
    const f = flags.get(path) ?? { path, score: 0, reasons: [] };
    f.score += score;
    if (!f.reasons.includes(reason)) f.reasons.push(reason);
    flags.set(path, f);
  };

  for (const s of touchedSymbols(snap, change.touched)) {
    for (const caller of snap.callers.get(s.id) ?? [])
      add(caller, s.inner ? 3 : 1, `uses ${s.name}`);
  }
  const importers = new Set<string>();
  for (const path of changed)
    for (const imp of snap.importers.get(path) ?? []) {
      importers.add(imp);
      add(imp, 1, `imports ${path}`);
    }

  for (const mid of importers)
    for (const far of snap.importers.get(mid) ?? [])
      add(far, 0.5, `imports ${mid}, which imports the change`);

  // The graph can't resolve every reference (dynamic access, re-export
  // chains, decorators, string keys). A file that names a changed symbol is
  // still a likely user: count distinctive names found in the text.
  const names = distinctiveNames(snap, touchedSymbols(snap, change.touched));
  if (names.length) {
    const re = new RegExp(`\\b(${names.map(escape).join('|')})\\b`);
    for (const [path, text] of snap.contents) {
      if (changed.has(path) || !re.test(text)) continue;
      const m = re.exec(text)![1];
      add(path, importers.has(path) ? 2 : 0.75, `names ${m}`);
    }
  }

  // The same logic often lives in parallel files (client-redis ↔ client-mqtt,
  // the same util copied into two packages): a fix to one is often needed in
  // the other.
  for (const path of changed)
    for (const [sib, how] of siblingsOf(
      path,
      snap.files.map((f) => f.path),
    ))
      add(
        sib,
        how === 'same name' ? 1.5 : 1,
        how === 'same name'
          ? 'same file name in another folder'
          : 'parallel file in the same folder',
      );

  const together = new Map<string, number>();
  for (const h of change.history) {
    if (!h.paths.some((p) => changed.has(p))) continue;
    for (const p of h.paths) together.set(p, (together.get(p) ?? 0) + 1);
  }
  for (const [p, n] of together)
    add(p, Math.min(2, n * 0.5), 'changed together before');

  return [...flags.values()].sort(
    (a, b) => b.score - a.score || a.path.localeCompare(b.path),
  );
}

/** Why a file that needed a change was or wasn't reachable (for the failure report). */
export function missBucket(
  snap: Snapshot,
  change: ChangeInput,
  missed: string,
): string {
  const changed = [...change.touched.keys()];
  const syms = touchedSymbols(snap, change.touched);
  if (syms.some((s) => snap.callers.get(s.id)?.has(missed)))
    return 'caller (ranked too low)';
  if (changed.some((p) => snap.importers.get(p)?.includes(missed)))
    return 'imports changed file, no symbol link';
  const text = snap.contents.get(missed) ?? '';
  const names = [
    ...new Set(syms.filter((s) => s.name.length > 3).map((s) => s.name)),
  ];
  if (
    names.some((n) =>
      new RegExp(`\\b${n.replace(/[^\w$]/g, '')}\\b`).test(text),
    )
  )
    return 'uses the name, graph missed the link';
  const twoHop = changed.some((p) =>
    (snap.importers.get(p) ?? []).some((mid) =>
      snap.importers.get(mid)?.includes(missed),
    ),
  );
  const all = snap.files.map((f) => f.path);
  if (changed.some((p) => siblingsOf(p, all).some(([x]) => x === missed)))
    return 'parallel file (sibling)';
  if (twoHop) return 'indirect (2 hops away)';
  if (
    change.history.some(
      (h) =>
        h.paths.includes(missed) && h.paths.some((p) => changed.includes(p)),
    )
  )
    return 'only history links it';
  if (!snap.files.some((f) => f.path === missed))
    return 'not a parsed source file';
  return 'no link in code or history';
}

const escape = (n: string) => n.replace(/[$]/g, '\\$');

/** Names specific enough to search for: not short, not used all over the repo. */
function distinctiveNames(
  snap: Snapshot,
  syms: { name: string; inner: boolean }[],
): string[] {
  const candidates = [
    ...new Set(
      syms
        .filter(
          (s) =>
            s.inner && s.name.length > 4 && /^[A-Za-z_$][\w$]*$/.test(s.name),
        )
        .map((s) => s.name),
    ),
  ];
  const cap = Math.max(8, Math.floor(snap.contents.size * 0.02));
  return candidates.filter((name) => {
    const re = new RegExp(`\\b${escape(name)}\\b`);
    let n = 0;
    for (const text of snap.contents.values())
      if (re.test(text) && ++n > cap) return false;
    return true;
  });
}

const split = (path: string) => {
  const slash = path.lastIndexOf('/');
  const base = path.slice(slash + 1);
  const dot = base.indexOf('.');
  return {
    dir: path.slice(0, slash + 1),
    base,
    ext: dot >= 0 ? base.slice(dot) : '',
    tokens: (dot >= 0 ? base.slice(0, dot) : base)
      .split(/[-_]|(?=[A-Z])/)
      .filter(Boolean)
      .map((t) => t.toLowerCase()),
  };
};

/** Files that look like parallel implementations of `path`. */
export function siblingsOf(
  path: string,
  all: string[],
): [string, 'same name' | 'parallel'][] {
  const me = split(path);
  const generic = new Set([
    'index',
    'main',
    'utils',
    'util',
    'types',
    'constants',
    'mod',
    '__init__',
  ]);
  if (me.tokens.every((t) => generic.has(t))) return [];
  const sameName = all.filter((p) => p !== path && split(p).base === me.base);
  const inDir = all.filter((p) => {
    if (p === path) return false;
    const o = split(p);
    if (
      o.dir !== me.dir ||
      o.ext !== me.ext ||
      o.tokens.length !== me.tokens.length ||
      me.tokens.length < 2
    )
      return false;
    const diff = o.tokens.filter((t, i) => t !== me.tokens[i]).length;
    return diff === 1;
  });
  const out: [string, 'same name' | 'parallel'][] = [];
  if (sameName.length <= 3)
    for (const p of sameName) out.push([p, 'same name']);
  if (inDir.length <= 6) for (const p of inDir) out.push([p, 'parallel']);
  return out;
}
