import ts from 'typescript';

import { isPythonPath, resolvePython } from './python/resolve-python';

const EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.d.ts',
  '.vue',
  '.svelte',
];
const INDEX_FILES = EXTENSIONS.map((ext) => `/index${ext}`);

interface PathsConfig {
  /** Directory the tsconfig lives in ("" = repo root). */
  dir: string;
  /** Absolute (repo-relative) base for non-relative imports, if baseUrl is set. */
  baseUrl: string | null;
  /** Pattern → repo-relative targets. */
  paths: [string, string[]][];
}

interface PackageInfo {
  dir: string;
  entries: string[];
}

/**
 * Turns an import specifier into a repo-relative file path, the way
 * TypeScript/Node would: relative paths, tsconfig `baseUrl`/`paths`
 * (e.g. "@/components/x"), and workspace packages from package.json names
 * (e.g. "@repo/database"). External packages resolve to null.
 */
export class ImportResolver {
  private readonly tsconfigs: PathsConfig[] = [];
  private readonly packages = new Map<string, PackageInfo>();

  constructor(
    private readonly files: Set<string>,
    configs: Map<string, string>,
  ) {
    for (const [path, text] of configs) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      if (name === 'package.json') this.addPackage(path, text);
    }
    for (const path of configs.keys()) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      if (name === 'tsconfig.json' || name === 'jsconfig.json') {
        const config = this.readTsconfig(path, configs, 0);
        if (config) this.tsconfigs.push(config);
      }
    }
    // Most specific (deepest) config first.
    this.tsconfigs.sort((a, b) => b.dir.length - a.dir.length);
  }

  resolve(fromFile: string, specifier: string): string | null {
    if (isPythonPath(fromFile))
      return resolvePython(this.files, fromFile, specifier);
    if (specifier.startsWith('.')) {
      return this.tryFile(join(dirname(fromFile), specifier));
    }
    if (specifier.startsWith('/')) return this.tryFile(specifier.slice(1));

    const config = this.tsconfigs.find(
      (c) => c.dir === '' || fromFile.startsWith(`${c.dir}/`),
    );
    if (config) {
      for (const [pattern, targets] of config.paths) {
        const star = pattern.indexOf('*');
        const prefix = star === -1 ? pattern : pattern.slice(0, star);
        const suffix = star === -1 ? '' : pattern.slice(star + 1);
        const matches =
          star === -1
            ? specifier === pattern
            : specifier.startsWith(prefix) &&
              specifier.endsWith(suffix) &&
              specifier.length >= prefix.length + suffix.length;
        if (!matches) continue;
        const captured =
          star === -1
            ? ''
            : specifier.slice(prefix.length, specifier.length - suffix.length);
        for (const target of targets) {
          const found = this.tryFile(target.replace('*', captured));
          if (found) return found;
        }
      }
      if (config.baseUrl !== null) {
        const found = this.tryFile(join(config.baseUrl, specifier));
        if (found) return found;
      }
    }

    return this.resolvePackage(specifier);
  }

  private resolvePackage(specifier: string): string | null {
    const parts = specifier.split('/');
    const name = specifier.startsWith('@')
      ? parts.slice(0, 2).join('/')
      : parts[0];
    const pkg = this.packages.get(name);
    if (!pkg) return null;
    const subpath = specifier.slice(name.length + 1);
    if (subpath) {
      return (
        this.tryFile(join(pkg.dir, subpath)) ??
        this.tryFile(join(pkg.dir, 'src', subpath))
      );
    }
    for (const entry of pkg.entries) {
      const found = this.tryFile(join(pkg.dir, entry));
      if (found) return found;
    }
    return (
      this.tryFile(join(pkg.dir, 'src/index')) ??
      this.tryFile(join(pkg.dir, 'index'))
    );
  }

  /** Exact file, then with extensions, then as a directory with an index file. */
  private tryFile(path: string): string | null {
    const clean = normalise(path);
    if (clean === null) return null;
    if (this.files.has(clean)) return clean;
    // ESM TypeScript writes "./x.js" for "./x.ts".
    const jsMatch = /\.(m|c)?jsx?$/.exec(clean);
    const stem = jsMatch ? clean.slice(0, jsMatch.index) : clean;
    for (const ext of EXTENSIONS) {
      if (this.files.has(stem + ext)) return stem + ext;
    }
    for (const index of INDEX_FILES) {
      if (this.files.has(clean + index)) return clean + index;
    }
    return null;
  }

  private addPackage(path: string, text: string): void {
    try {
      const json = JSON.parse(text) as {
        name?: unknown;
        main?: unknown;
        module?: unknown;
        types?: unknown;
        source?: unknown;
        exports?: unknown;
      };
      if (typeof json.name !== 'string') return;
      const entries: string[] = [];
      const exportsField = json.exports;
      if (typeof exportsField === 'string') entries.push(exportsField);
      else if (exportsField && typeof exportsField === 'object') {
        const dot = (exportsField as Record<string, unknown>)['.'];
        collectStrings(dot ?? exportsField, entries);
      }
      for (const field of [json.source, json.types, json.module, json.main]) {
        if (typeof field === 'string') entries.push(field);
      }
      this.packages.set(json.name, { dir: dirname(path), entries });
    } catch {
      // Invalid package.json: ignore.
    }
  }

  private readTsconfig(
    path: string,
    configs: Map<string, string>,
    depth: number,
  ): PathsConfig | null {
    const text = configs.get(path);
    if (text === undefined || depth > 4) return null;
    const parsed = ts.parseConfigFileTextToJson(path, text);
    const config = parsed.config as
      | {
          extends?: string | string[];
          compilerOptions?: {
            baseUrl?: string;
            paths?: Record<string, string[]>;
          };
        }
      | undefined;
    if (!config) return null;
    const dir = dirname(path);

    let inherited: PathsConfig | null = null;
    const parents = Array.isArray(config.extends)
      ? config.extends
      : config.extends
        ? [config.extends]
        : [];
    for (const parent of parents) {
      if (!parent.startsWith('.')) continue;
      let parentPath = normalise(join(dir, parent)) ?? '';
      if (!parentPath.endsWith('.json')) parentPath += '.json';
      inherited =
        this.readTsconfig(parentPath, configs, depth + 1) ?? inherited;
    }

    const options = config.compilerOptions ?? {};
    const baseUrl =
      options.baseUrl !== undefined
        ? normalise(join(dir, options.baseUrl))
        : (inherited?.baseUrl ?? null);
    const pathsBase = baseUrl ?? dir;
    const paths: [string, string[]][] = options.paths
      ? Object.entries(options.paths).map(([pattern, targets]) => [
          pattern,
          targets.map((t) => normalise(join(pathsBase, t)) ?? t),
        ])
      : (inherited?.paths ?? []);

    if (!paths.length && baseUrl === null)
      return inherited ? { ...inherited, dir } : null;
    return { dir, baseUrl, paths };
  }
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') {
    for (const key of [
      'source',
      'types',
      'import',
      'require',
      'default',
      'node',
    ]) {
      collectStrings((value as Record<string, unknown>)[key], out);
    }
  }
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

function join(...parts: string[]): string {
  return parts.filter(Boolean).join('/');
}

/** Resolves "." and ".." segments; null if the path escapes the repo root. */
export function normalise(path: string): string | null {
  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(segment);
  }
  return out.join('/');
}
