/**
 * How to build, test and run a repository, from its package.json files and
 * CI workflows: what an agent otherwise works out by trial and error at the
 * start of every task.
 */

export interface PackageInfo {
  /** Folder of the package.json ("" for the repository root). */
  root: string;
  name?: string;
  scripts?: Record<string, string>;
  packageManager?: string;
}

export interface WorkflowInfo {
  path: string;
  text: string;
}

/** Scripts worth listing, in this order. */
const USEFUL =
  /^(dev|start|build|test|test:[\w:-]+|e2e|lint|lint:[\w:-]+|typecheck|type-check|check|format|db:[\w:-]+|migrate[\w:-]*|prisma:[\w:-]+|seed)$/;
const PER_PACKAGE = 8;
const MAX_PACKAGES = 6;
const MAX_CI_STEPS = 10;

/** Folders that usually hold a monorepo's packages. */
const PACKAGE_DIRS = new Set(['apps', 'packages', 'services', 'libs']);

/** Where package.json files are likely to be, from the scanned file paths. */
export function packageRoots(paths: string[]): string[] {
  // Monorepo packages (apps/web) first, then any top-level folder with code
  // (frontend/, server/): either may hold its own package.json.
  const nested = new Set<string>();
  const top = new Set<string>();
  for (const p of paths) {
    const parts = p.split('/');
    if (parts.length > 2 && PACKAGE_DIRS.has(parts[0]))
      nested.add(`${parts[0]}/${parts[1]}`);
    else if (parts.length > 1 && !PACKAGE_DIRS.has(parts[0])) top.add(parts[0]);
  }
  return ['', ...[...nested].sort(), ...[...top].sort()].slice(
    0,
    MAX_PACKAGES + 1,
  );
}

/** The `run:` commands of a GitHub Actions workflow, in order. */
export function workflowRuns(text: string): string[] {
  const out: string[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)-?\s*run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const value = m[2].trim();
    if (value && !/^[|>][-+]?$/.test(value)) {
      out.push(value.replace(/^["']|["']$/g, ''));
      continue;
    }
    // Block scalar: the indented lines that follow.
    const indent = m[1].length;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (!line.trim()) continue;
      if (line.length - line.trimStart().length <= indent) break;
      out.push(line.trim());
    }
  }
  return out.filter((c) => !/^(echo|cd)\b/.test(c));
}

function manager(root: PackageInfo | undefined): 'pnpm' | 'yarn' | 'npm' {
  const pm = root?.packageManager ?? '';
  if (pm.startsWith('pnpm')) return 'pnpm';
  if (pm.startsWith('yarn')) return 'yarn';
  return 'npm';
}

function invoke(
  pm: 'pnpm' | 'yarn' | 'npm',
  pkg: PackageInfo,
  script: string,
): string {
  if (!pkg.root) return pm === 'npm' ? `npm run ${script}` : `${pm} ${script}`;
  if (pm === 'pnpm' && pkg.name) return `pnpm --filter ${pkg.name} ${script}`;
  if (pm === 'yarn' && pkg.name) return `yarn workspace ${pkg.name} ${script}`;
  return `cd ${pkg.root} && npm run ${script}`;
}

export function formatCommands(
  packages: PackageInfo[],
  workflows: WorkflowInfo[],
  extra: string[] = [],
): string[] {
  const pm = manager(packages.find((p) => p.root === ''));
  const out: string[] = [...extra];
  for (const pkg of packages) {
    const scripts = Object.keys(pkg.scripts ?? {})
      // Watch modes never exit: an agent must not start one.
      .filter((s) => USEFUL.test(s) && !/watch/i.test(s))
      .slice(0, PER_PACKAGE);
    if (!scripts.length) continue;
    out.push(
      `- ${pkg.root || 'root'}${pkg.root ? '' : ` (${pm})`}: ${scripts
        .map((s) => `${s} \`${invoke(pm, pkg, s)}\``)
        .join(' · ')}`,
    );
  }
  for (const wf of workflows) {
    const runs = workflowRuns(wf.text).slice(0, MAX_CI_STEPS);
    if (runs.length)
      out.push(
        `- CI ${wf.path} runs: ${runs.map((r) => `\`${r}\``).join(' · ')}`,
      );
  }
  return out.length
    ? [
        '',
        '## Commands (from package.json, the repo layout and CI; CI is what must pass)',
        ...out,
      ]
    : [];
}

/**
 * How to run a Python project's tests, from where its pytest files are:
 * from the folder that holds them all (backend/), or the repo root.
 */
export function pythonCommands(paths: string[]): string[] {
  const tests = paths.filter((p) =>
    /(^|\/)(test_[^/]+|[^/]+_test)\.py$/.test(p),
  );
  if (!tests.length) return [];
  const top = tests[0].split('/')[0];
  const shared =
    tests.every((p) => p.split('/')[0] === top && p.includes('/')) &&
    !/^tests?$/.test(top)
      ? top
      : '';
  return [
    `- ${shared || 'root'} (Python): test \`${shared ? `cd ${shared} && ` : ''}python -m pytest\``,
  ];
}
