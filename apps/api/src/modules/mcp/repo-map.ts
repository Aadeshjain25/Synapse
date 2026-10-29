import { isDemoPath, isTestPath } from '../scans/pipeline/cleanup/paths';

/**
 * A one-screen map of a repository from its code graph: the main areas,
 * where requests come in, the most used code, where tests live and the
 * frameworks in use. Replaces the agent's first minutes of exploring an
 * unfamiliar codebase (listing folders, opening files to see what's where).
 */

export interface MapFile {
  id: string;
  path: string;
  loc: number;
}

export interface MapSymbol {
  fileId: string;
  qualifiedName: string;
  kind: string;
  usedBy: number;
  /** Unexported names are file-local helpers, not an area's main code. */
  exported?: boolean;
}

interface Area {
  path: string;
  files: number;
  loc: number;
}

/** Folders with more files than this are split into their subfolders. */
const SPLIT_ABOVE = 25;
const MAX_AREAS = 30;
const MAX_DEPTH = 5;
/** Smaller areas listed by name after the main ones. */
const MAX_HIDDEN_LISTED = 20;

interface Node {
  files: MapFile[];
  children: Map<string, Node>;
}

const total = (node: Node): { files: number; loc: number } => {
  let files = node.files.length;
  let loc = node.files.reduce((n, f) => n + f.loc, 0);
  for (const child of node.children.values()) {
    const t = total(child);
    files += t.files;
    loc += t.loc;
  }
  return { files, loc };
};

/** Group files into areas: big folders are split, small ones kept whole. */
export function areasOf(files: MapFile[]): Area[] {
  const root: Node = { files: [], children: new Map() };
  for (const f of files) {
    const parts = f.path.split('/');
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      let child = node.children.get(dir);
      if (!child) {
        child = { files: [], children: new Map() };
        node.children.set(dir, child);
      }
      node = child;
    }
    node.files.push(f);
  }
  const areas: Area[] = [];
  const walk = (node: Node, path: string, depth: number) => {
    const t = total(node);
    if (
      path &&
      (t.files <= SPLIT_ABOVE || !node.children.size || depth >= MAX_DEPTH)
    ) {
      areas.push({ path, ...t });
      return;
    }
    if (node.files.length) {
      areas.push({
        path: path || '.',
        files: node.files.length,
        loc: node.files.reduce((n, f) => n + f.loc, 0),
      });
    }
    for (const [name, child] of node.children)
      walk(child, path ? `${path}/${name}` : name, depth + 1);
  };
  walk(root, '', 0);
  return areas;
}

const ENTRY =
  /(^|\/)(main|server|index|app)\.[cm]?[jt]sx?$|(^|\/)(__main__|main|app|wsgi|asgi|manage)\.py$/;
const ROUTE =
  /(controller|routes?|router|resolver)\.[cm]?[jt]sx?$|(^|\/)app\/api\/.*route\.[jt]s$|(^|\/)(views|urls|routes?|routers?|endpoints|api)\.py$|(^|\/)(routes|routers|endpoints|views)\/[^/]+\.py$/;
const PAGE =
  /(^|\/)app\/(.*\/)?page\.[jt]sx?$|(^|\/)pages\/(?!api\/).+\.[jt]sx?$/;

const n = (x: number) => x.toLocaleString('en-US');
const fileCount = (x: number) => `${n(x)} file${x === 1 ? '' : 's'}`;

export function buildRepoMap(input: {
  name: string;
  commit: string | null;
  files: MapFile[];
  symbols: MapSymbol[];
}): string[] {
  const { files, symbols } = input;
  const allCode = files.filter((f) => !isTestPath(f.path));
  // Example apps describe how to USE the project, not the project itself: one
  // summary line, kept out of areas, entry files and most used code (unless
  // the repo is nothing but examples).
  const examples = allCode.filter((f) => isDemoPath(f.path));
  const code =
    examples.length < allCode.length
      ? allCode.filter((f) => !isDemoPath(f.path))
      : allCode;
  const inCode = new Set(code.map((f) => f.path));
  const tests = files.filter((f) => isTestPath(f.path));
  const loc = files.reduce((s, f) => s + f.loc, 0);
  const pathById = new Map(files.map((f) => [f.id, f.path]));

  const out = [
    `# Map of ${input.name}${input.commit ? ` (scan ${input.commit.slice(0, 7)})` : ''}: ${fileCount(files.length)}, ${n(loc)} lines of code`,
  ];

  // Areas, each with its most used declarations.
  let areas = areasOf(code);
  let hidden: Area[] = [];
  if (areas.length > MAX_AREAS) {
    const bySize = [...areas].sort((a, b) => b.loc - a.loc);
    hidden = bySize
      .slice(MAX_AREAS)
      .sort((a, b) => a.path.localeCompare(b.path));
    areas = bySize
      .slice(0, MAX_AREAS)
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  const inArea = (path: string, area: string) =>
    area === '.' ? !path.includes('/') : path.startsWith(`${area}/`);
  const topIn = (area: string) =>
    symbols
      .filter((s) => {
        const p = pathById.get(s.fileId);
        // Used once is a detail; unexported is a file's private helper.
        return (
          p &&
          !isTestPath(p) &&
          inArea(p, area) &&
          s.usedBy >= 2 &&
          s.exported !== false
        );
      })
      .sort((a, b) => b.usedBy - a.usedBy)
      .slice(0, 3)
      .map((s) => `${s.qualifiedName} (${s.usedBy})`);
  // An area with no shared code (pages, scripts) is described by its files:
  // a page by its folder ("ask"), anything else by its name.
  const filesIn = (area: string) =>
    code
      .filter((f) => inArea(f.path, area))
      .sort((a, b) => b.loc - a.loc)
      .slice(0, 4)
      .map((f) => {
        const parts = f.path.split('/');
        const name = parts[parts.length - 1].replace(/\.[^.]+$/, '');
        return PAGE.test(f.path) && parts.length > 1
          ? parts[parts.length - 2]
          : name;
      });
  out.push('', '## Areas (files, lines; most used code)');
  for (const a of areas) {
    const top = topIn(a.path);
    const named = top.length
      ? top.join(', ')
      : [...new Set(filesIn(a.path))].join(', ');
    out.push(
      `- ${a.path}/  ${fileCount(a.files)}, ${n(a.loc)} loc${named ? ` · ${top.length ? '' : 'files: '}${named}` : ''}`,
    );
  }
  if (code !== allCode && examples.length) {
    const roots = new Map<string, Set<string>>();
    for (const f of examples) {
      const m =
        /^(.*?(?:integration|samples?|examples?|demos?|playground|benchmarks?))\/([^/]+)/.exec(
          f.path,
        );
      if (!m?.[1]) continue;
      const apps = roots.get(m[1]) ?? new Set<string>();
      if (m[2] && f.path.split('/').length > m[1].split('/').length + 1)
        apps.add(m[2]);
      roots.set(m[1], apps);
    }
    for (const [root, apps] of roots) {
      const inRoot = examples.filter((f) => f.path.startsWith(`${root}/`));
      out.push(
        `- ${root}/  ${apps.size ? `${n(apps.size)} example app${apps.size === 1 ? '' : 's'}, ` : ''}${fileCount(inRoot.length)}, ${n(inRoot.reduce((s2, f) => s2 + f.loc, 0))} loc (how to use it, not the code itself)`,
      );
    }
  }
  if (hidden.length) {
    const shown = hidden.slice(0, MAX_HIDDEN_LISTED).map((a) => `${a.path}/`);
    out.push(
      `- smaller areas: ${shown.join(', ')}${hidden.length > shown.length ? ` +${hidden.length - shown.length} more` : ''}`,
    );
  }

  // Where requests come in.
  const entries = code.filter(
    (f) => ENTRY.test(f.path) && f.path.split('/').length <= 4,
  );
  const routes = code.filter((f) => ROUTE.test(f.path));
  const pages = code.filter((f) => PAGE.test(f.path));
  if (entries.length || routes.length || pages.length) {
    out.push('', '## Where things start');
    if (entries.length)
      out.push(
        `- Entry files: ${entries
          .slice(0, 6)
          .map((f) => f.path)
          .join(', ')}`,
      );
    if (routes.length)
      out.push(
        `- API routes: ${fileCount(routes.length)}, e.g. ${routes
          .slice(0, 4)
          .map((f) => f.path)
          .join(', ')}`,
      );
    if (pages.length)
      out.push(
        `- Pages: ${pages.length}, e.g. ${pages
          .slice(0, 4)
          .map((f) => f.path)
          .join(', ')}`,
      );
  }

  // Most used code overall: reuse these.
  const core = symbols
    .filter((s) => {
      const p = pathById.get(s.fileId);
      return p && inCode.has(p) && s.usedBy >= 3 && s.exported !== false;
    })
    .sort((a, b) => b.usedBy - a.usedBy)
    .slice(0, 10);
  if (core.length) {
    out.push('', '## Most used code (reuse before writing new)');
    for (const s of core)
      out.push(
        `- ${s.qualifiedName} (${s.kind.toLowerCase()}, used by ${s.usedBy}) · ${pathById.get(s.fileId)}`,
      );
  }

  // Tests.
  if (tests.length) {
    const patterns = new Map<string, number>();
    for (const t of tests) {
      const kind = /\.e2e-spec\./.test(t.path)
        ? '*.e2e-spec.* (end to end)'
        : /(^|\/)__tests__\//.test(t.path)
          ? '__tests__/ folders'
          : /(^|\/)(test_[^/]+|[^/]+_test|conftest)\.py$/.test(t.path)
            ? 'pytest files (test_*.py)'
            : /\.spec\./.test(t.path)
              ? '*.spec.* next to code'
              : /\.test\./.test(t.path)
                ? '*.test.* next to code'
                : 'test/ folders';
      patterns.set(kind, (patterns.get(kind) ?? 0) + 1);
    }
    out.push(
      '',
      `## Tests: ${fileCount(tests.length)} · ${[...patterns.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([k, c]) => `${k} (${c})`)
        .join(', ')}`,
    );
  } else {
    out.push('', '## Tests: none found');
  }

  // Frameworks, from file conventions.
  const count = (re: RegExp) => code.filter((f) => re.test(f.path)).length;
  const stack: string[] = [];
  const nest = count(/\.module\.ts$/);
  if (nest >= 2 && count(/\.controller\.ts$/))
    stack.push(`NestJS (${nest} modules)`);
  if (count(/(^|\/)app\/(.*\/)?(page|layout)\.[jt]sx$/))
    stack.push('Next.js app router');
  else if (count(/(^|\/)pages\/_app\.[jt]sx?$/))
    stack.push('Next.js pages router');
  if (count(/\.tsx$/) || count(/\.jsx$/)) stack.push('React (.tsx/.jsx)');
  if (files.some((f) => /(^|\/)prisma\//.test(f.path))) stack.push('Prisma');
  const python = count(/\.py$/);
  if (python) {
    if (count(/(^|\/)manage\.py$/)) stack.push('Django');
    if (count(/(^|\/)alembic\//)) stack.push('Alembic migrations');
    stack.push(`Python (${fileCount(python)})`);
  }
  if (count(/(^|\/)routes?\//)) stack.push('route folders');
  if (stack.length) out.push(`## Stack spotted: ${stack.join(', ')}`);

  out.push(
    '',
    'Next: plan_change for a task, read_code for a file outline, find_existing before writing helpers.',
  );
  return out;
}
