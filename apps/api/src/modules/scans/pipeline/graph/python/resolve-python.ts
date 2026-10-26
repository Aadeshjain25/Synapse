/** Python source files (stubs included). */
export function isPythonPath(path: string): boolean {
  return /\.pyi?$/.test(path);
}

/**
 * Turns a Python import into a repo-relative file, the way Python finds
 * modules: relative imports (`from .models import …`, `..`) from the
 * importing file's package, absolute ones (`app.models`) from the nearest
 * folder that contains them (repo root, `src/`, `backend/`…). Packages are
 * their `__init__.py`. Third-party modules resolve to null.
 */
export function resolvePython(
  files: Set<string>,
  fromFile: string,
  specifier: string,
): string | null {
  const dots = /^\.*/.exec(specifier)?.[0].length ?? 0;
  const rest = specifier.slice(dots).split('.').filter(Boolean).join('/');
  if (dots > 0) {
    let base = dirname(fromFile);
    for (let up = 1; up < dots; up++) {
      if (!base) return null;
      base = dirname(base);
    }
    return moduleFile(files, rest ? join(base, rest) : base);
  }
  if (!rest) return null;
  // Absolute: try the importing file's folders, nearest first, then src/.
  const roots: string[] = [];
  for (let dir = dirname(fromFile); ; dir = dirname(dir)) {
    roots.push(dir);
    if (!dir) break;
  }
  roots.push('src');
  for (const root of roots) {
    const found = moduleFile(files, join(root, rest));
    if (found) return found;
  }
  return null;
}

function moduleFile(files: Set<string>, path: string): string | null {
  for (const candidate of [
    `${path}.py`,
    `${path}.pyi`,
    join(path, '__init__.py'),
    join(path, '__init__.pyi'),
  ]) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}

const dirname = (path: string) => {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
};
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);
