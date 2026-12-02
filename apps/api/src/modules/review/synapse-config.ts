import type { Severity } from './types';

/**
 * `.synapse.yml` at the repository root:
 *
 *   enabled: true            # false: no AI review on this repo
 *   severity: medium         # lowest severity posted (low | medium | high)
 *   rules:                   # team rules the reviewer checks
 *     - Every API handler checks the workspace id.
 *   ignore:                  # paths never reviewed (globs)
 *     - "docs/**"
 *     - "**\/*.generated.ts"
 *
 * Parsed by a small strict reader for exactly this shape (no YAML
 * dependency): unknown keys and bad values are reported, not guessed.
 */
export interface SynapseConfig {
  enabled: boolean;
  severity: Severity | null;
  rules: string[];
  ignore: string[];
}

export interface ParsedConfig {
  config: SynapseConfig;
  /** Problems found; the rest of the file still applies. */
  errors: string[];
}

export const DEFAULT_CONFIG: SynapseConfig = {
  enabled: true,
  severity: null,
  rules: [],
  ignore: [],
};

const unquote = (v: string): string => {
  const t = v.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  )
    return t.slice(1, -1);
  return t;
};

/** Drops a `# comment` that is not inside quotes. */
function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1])))
      return line.slice(0, i);
  }
  return line;
}

/** Inline list: `[a, "b", 'c']`. */
function inlineList(v: string): string[] | null {
  const t = v.trim();
  if (!t.startsWith('[') || !t.endsWith(']')) return null;
  const inner = t.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map(unquote)
    .filter((x) => x.length > 0);
}

export function parseSynapseConfig(text: string | null): ParsedConfig {
  const config: SynapseConfig = { ...DEFAULT_CONFIG, rules: [], ignore: [] };
  const errors: string[] = [];
  if (!text) return { config, errors };
  let listKey: 'rules' | 'ignore' | null = null;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const [i, raw] of lines.entries()) {
    const line = stripComment(raw).replace(/\s+$/, '');
    if (!line.trim()) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item) {
      if (!listKey) {
        errors.push(`line ${i + 1}: list item outside "rules" or "ignore"`);
        continue;
      }
      const value = unquote(item[1]);
      if (value) config[listKey].push(value);
      continue;
    }
    const kv = /^([A-Za-z_]+)\s*:\s*(.*)$/.exec(line);
    if (!kv || /^\s/.test(line)) {
      errors.push(`line ${i + 1}: expected "key: value"`);
      listKey = null;
      continue;
    }
    const [, key, value] = kv;
    listKey = null;
    switch (key) {
      case 'enabled': {
        const v = unquote(value).toLowerCase();
        if (/^(true|yes|on)$/.test(v)) config.enabled = true;
        else if (/^(false|no|off)$/.test(v)) config.enabled = false;
        else errors.push(`line ${i + 1}: enabled must be true or false`);
        break;
      }
      case 'severity': {
        const v = unquote(value).toLowerCase();
        if (v === 'low' || v === 'medium' || v === 'high') config.severity = v;
        else errors.push(`line ${i + 1}: severity must be low, medium or high`);
        break;
      }
      case 'rules':
      case 'ignore': {
        if (!value.trim()) {
          listKey = key;
          break;
        }
        const list = inlineList(value);
        if (list) config[key].push(...list);
        else errors.push(`line ${i + 1}: ${key} must be a list`);
        break;
      }
      default:
        errors.push(`line ${i + 1}: unknown key "${key}"`);
    }
  }
  config.rules = config.rules.slice(0, 30).map((r) => r.slice(0, 300));
  config.ignore = config.ignore.slice(0, 100);
  return { config, errors };
}

/** Glob → RegExp: `**` any directories, `*` within a segment, `?` one char. */
export function globToRegExp(glob: string): RegExp {
  let g = glob.trim().replace(/^\.\//, '');
  // "dir/" means everything under it; a bare name matches at any depth.
  if (g.endsWith('/')) g += '**';
  if (!g.includes('/')) g = `**/${g}`;
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*') {
      if (g[i + 1] === '*') {
        const slash = g[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function ignoreMatcher(globs: string[]): (path: string) => boolean {
  const res = globs.map(globToRegExp);
  return (path) => res.some((r) => r.test(path));
}
