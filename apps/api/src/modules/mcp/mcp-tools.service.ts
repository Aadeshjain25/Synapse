import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FindingType,
  RepositoryStatus,
  type GithubInstallation,
  type Repository,
  type Scan,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { ExploreService } from '../explore/explore.service';
import { ScansService } from '../scans/scans.service';
import {
  keyLines,
  lineAt,
  MAX_SNIPPET_LINES,
  numbered,
  outline,
  signatureOf,
} from './code';
import { CommitHistoryService, formatCommit } from './commit-history.service';
import { buildPlan, findSymbols, testsFor, type PlanSymbol } from './plan';

type RepoWithInstallation = Repository & {
  installation: GithubInstallation | null;
};

/** Files whose code plan_change quotes (signature + key lines). */
const PLAN_CODE_FILES = 4;
const PLAN_CODE_SYMBOLS = 2;
/** Caller files whose lines blast_radius quotes. */
const BLAST_CODE_FILES = 10;

export { MCP_TOOLS, type McpTool } from './mcp-tools.definitions';

export class ToolInputError extends Error {}

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const lines = (start: number | null, end: number | null) =>
  start ? (end && end !== start ? `L${start}–${end}` : `L${start}`) : '';

/**
 * The tools behind Synapse's MCP server. Every call is scoped to the token's
 * workspace and answers from the latest successful scan plus synced history.
 */
@Injectable()
export class McpToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scans: ScansService,
    private readonly explore: ExploreService,
    private readonly commits: CommitHistoryService,
  ) {}

  async call(
    workspaceId: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    switch (name) {
      case 'plan_change':
        return this.planChange(workspaceId, args);
      case 'why':
        return this.why(workspaceId, args);
      case 'blast_radius':
        return this.blastRadius(workspaceId, args);
      case 'find_existing':
        return this.findExisting(workspaceId, args);
      case 'read_code':
        return this.readCode(workspaceId, args);
      case 'tests_for':
        return this.testsFor(workspaceId, args);
      case 'list_repositories':
        return this.listRepositories(workspaceId);
      default:
        throw new ToolInputError(`Unknown tool "${name}".`);
    }
  }

  // ─── tools ──────────────────────────────────────────────────────────────

  private async listRepositories(workspaceId: string): Promise<string> {
    const repos = await this.prisma.repository.findMany({
      where: { workspaceId, status: RepositoryStatus.ACTIVE },
      orderBy: { fullName: 'asc' },
    });
    if (!repos.length)
      return 'No repositories are connected to this workspace yet. Connect one at Synapse → Repositories.';
    return [
      `${repos.length} repositor${repos.length === 1 ? 'y' : 'ies'}:`,
      ...repos.map(
        (r) =>
          `- ${r.fullName} (default branch ${r.defaultBranch}; ${r.lastScannedAt ? `scanned ${r.lastScannedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'not scanned yet'})`,
      ),
    ].join('\n');
  }

  private async planChange(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const task = str(args.task);
    if (!task) throw new ToolInputError('"task" is required.');
    const hints = Array.isArray(args.paths)
      ? args.paths
          .filter((p): p is string => typeof p === 'string')
          .slice(0, 20)
      : [];
    const { repo, scan } = await this.context(workspaceId, args.repository);
    const data = await this.graph(scan.id);
    const decisions = await this.prisma.decisionLink.findMany({
      where: {
        decision: { repositoryId: repo.id, status: { not: 'REJECTED' } },
      },
      include: {
        decision: { include: { pullRequest: { select: { number: true } } } },
      },
      take: 5000,
    });

    const plan = buildPlan({
      task,
      hints,
      files: data.files,
      symbols: data.symbols,
      decisions: decisions.map((l) => ({
        summary: l.decision.summary,
        rationale: l.decision.rationale,
        confirmed: l.decision.status === 'CONFIRMED',
        pullRequest: l.decision.pullRequest?.number ?? null,
        path: l.path,
        startLine: l.startLine,
        endLine: l.endLine,
      })),
      importers: data.importers,
      deadCode: data.deadCode,
    });

    const out: string[] = [
      `# Plan: ${task}`,
      `Repository ${repo.fullName} at ${scan.commitSha?.slice(0, 7) ?? 'latest scan'} · keywords: ${plan.keywords.join(', ') || '(none)'}`,
      '',
    ];
    if (!plan.files.length) {
      out.push(
        'No files clearly match this task. Try naming the feature, route, model or function involved, pass known paths in "paths", or use find_existing.',
      );
      return out.join('\n');
    }

    // Quote the signature and the lines that mention the task for the top
    // files, so the agent can plan without opening them.
    const code = new Map<string, string[] | null>();
    await Promise.all(
      plan.files
        .slice(0, PLAN_CODE_FILES)
        .map(async (f) =>
          code.set(f.path, await this.source(workspaceId, repo, f.path)),
        ),
    );

    out.push('## Files to touch (most relevant first)');
    plan.files.forEach((f, i) => {
      out.push(
        `${i + 1}. ${f.path}${f.entry ? '  ← entry point' : ''}  [${f.matched.join(', ')}${f.dependents ? `; imported by ${f.dependents}` : ''}]`,
      );
      const text = code.get(f.path);
      f.symbols.forEach((sym, k) => {
        out.push(
          `   - ${sym.qualifiedName} ${lines(sym.startLine, sym.endLine)} (${sym.kind.toLowerCase()}${sym.usedBy ? `, used by ${sym.usedBy}` : ''})`,
        );
        if (!text || k >= PLAN_CODE_SYMBOLS) return;
        out.push(
          `       ${sym.startLine}: ${signatureOf(text, sym.startLine)}`,
        );
        // A class's body is its members, already listed on their own.
        if (sym.kind === 'CLASS') return;
        for (const key of keyLines(
          text,
          sym.startLine,
          sym.endLine,
          plan.keywords,
        ))
          out.push(`       ${key.line}: ${key.text}`);
      });
      for (const d of f.decisions) {
        out.push(
          `   - why: "${d.summary}"${d.startLine ? ` ${lines(d.startLine, d.endLine)}` : ''}${d.pullRequest ? ` (PR #${d.pullRequest})` : ''}${d.confirmed ? ' [confirmed]' : ''}`,
        );
      }
    });
    out.push('');

    if (plan.reuse.length) {
      out.push('## Reuse before writing new code');
      for (const r of plan.reuse) {
        out.push(
          `- ${r.qualifiedName} in ${r.path}:${r.startLine} (used by ${r.usedBy})`,
        );
      }
      out.push('');
    }
    if (plan.guardrails.length) {
      out.push("## Guardrails (don't break these)");
      plan.guardrails.forEach((g) => out.push(`- ${g}`));
      out.push('');
    }
    if (plan.tests.length) {
      out.push('## Tests to run');
      plan.tests.forEach((t) => out.push(`- ${t}`));
      out.push('');
    }
    out.push('## Suggested steps (small, safe changes)');
    plan.steps.forEach((s, i) =>
      out.push(`${i + 1}. ${s.title}: ${s.files.join(', ')}`),
    );
    out.push(
      `${plan.steps.length + 1}. Run the tests above; check callers of anything whose signature changed (use blast_radius).`,
      '',
      'Need more of a function? read_code with its name returns just that function. Line numbers are from the last scan.',
    );
    return out.join('\n');
  }

  private async why(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const path = str(args.path)?.replace(/^\.?\//, '');
    if (!path) throw new ToolInputError('"path" is required.');
    const line = typeof args.line === 'number' ? Math.floor(args.line) : null;
    const { repo, scan } = await this.context(workspaceId, args.repository);
    const story = await this.fileStory(workspaceId, repo.id, path);

    const out = [`# Why ${path}${line ? ` L${line}` : ''}`];
    if (line) {
      const at = story.symbols
        .filter((s) => s.startLine <= line && s.endLine >= line)
        .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
      if (at)
        out.push(
          `Line ${line} is in ${at.qualifiedName} (${lines(at.startLine, at.endLine)}, used by ${at.usedBy}).`,
        );
    }
    const covers = (d: (typeof story.decisions)[number]) =>
      !!line &&
      !!d.startLine &&
      d.startLine <= line &&
      (d.endLine ?? d.startLine) >= line;
    const decisions = [...story.decisions].sort(
      (a, b) => Number(covers(b)) - Number(covers(a)),
    );
    const atLine = line ? decisions.filter(covers) : decisions;

    // Commit messages explain code that never went through a PR.
    const commitLines: string[] = [];
    if (repo.installation && scan.commitSha && (line || !atLine.length)) {
      const { installationId } = repo.installation;
      if (line) {
        const commit = await this.commits.blameLine(
          installationId,
          repo.owner,
          repo.name,
          scan.commitSha,
          path,
          line,
        );
        if (commit)
          commitLines.push(
            `## Commit that last changed line ${line}`,
            ...formatCommit(commit),
          );
      } else {
        const list = await this.commits.fileCommits(
          installationId,
          repo.owner,
          repo.name,
          scan.commitSha,
          path,
        );
        if (list.length)
          commitLines.push(
            '## Latest commits to this file',
            ...list.flatMap(formatCommit),
          );
      }
    }

    if (decisions.length) {
      out.push(
        '',
        line && !atLine.length
          ? `## Decisions elsewhere in this file (none cover line ${line})`
          : '## Decisions',
      );
      for (const d of decisions.slice(0, 6)) {
        out.push(
          `- ${d.summary}${d.startLine ? ` (${lines(d.startLine, d.endLine)})` : ''}${d.pullRequest ? ` · PR #${d.pullRequest}` : ''}${d.status === 'CONFIRMED' ? ' · confirmed' : ''}`,
        );
        if (d.rationale && d.rationale !== d.summary)
          out.push(`  ${d.rationale.replace(/\s+/g, ' ').slice(0, 400)}`);
        if (d.url) out.push(`  ${d.url}`);
      }
    } else {
      const words = story.pullRequests.filter((p) => p.excerpt).slice(0, 3);
      if (words.length) {
        out.push(
          '',
          '## No recorded decision; what the PRs that changed it said',
        );
        for (const pr of words)
          out.push(`- PR #${pr.number} ${pr.title}: ${pr.excerpt}`);
      } else if (!commitLines.length) {
        out.push(
          '',
          'No recorded decisions, PRs or commit messages for this file. Treat odd-looking code as intentional until you can confirm otherwise.',
        );
      }
    }
    if (commitLines.length) out.push('', ...commitLines);
    if (story.owners.length) {
      out.push(
        '',
        `Who knows this code: ${story.owners.map((o) => `${o.login} (${o.pullRequests} PRs)`).join(', ')}`,
      );
    }
    return out.join('\n');
  }

  private async blastRadius(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const path = str(args.path)?.replace(/^\.?\//, '');
    if (!path) throw new ToolInputError('"path" is required.');
    const symbol = str(args.symbol)?.toLowerCase();
    const { repo } = await this.context(workspaceId, args.repository);
    const story = await this.fileStory(workspaceId, repo.id, path);

    const groups = story.usedBy
      .map((g) => ({
        ...g,
        calls: symbol
          ? g.calls.filter((c) => {
              const t = c.target.toLowerCase();
              return t === symbol || t.endsWith(`.${symbol}`);
            })
          : g.calls,
      }))
      .filter((g) => g.calls.length);
    const places = groups.reduce((n, g) => n + g.calls.length, 0);
    // The calling line itself, so the agent rarely has to open each caller.
    const callerCode = new Map<string, string[] | null>();
    await Promise.all(
      groups
        .slice(0, BLAST_CODE_FILES)
        .map(async (g) =>
          callerCode.set(g.path, await this.source(workspaceId, repo, g.path)),
        ),
    );
    const out = [
      `# Blast radius of ${path}${symbol ? ` → ${args.symbol as string}` : ''}`,
      places
        ? `${places} call site${places === 1 ? '' : 's'} in ${groups.length} other file${groups.length === 1 ? '' : 's'}:`
        : 'No callers in other files.',
    ];
    for (const g of groups) {
      out.push(`- ${g.path}`);
      for (const c of g.calls.slice(0, 10)) {
        const text = lineAt(callerCode.get(g.path) ?? null, c.line);
        out.push(
          `  - L${c.line} in ${c.symbol} → ${c.target}${text ? `: ${text}` : ''}`,
        );
      }
      if (g.calls.length > 10) out.push(`  - …${g.calls.length - 10} more`);
    }
    if (!symbol && story.importedBy.length) {
      out.push('', `Imported by ${story.importedBy.length} file(s):`);
      story.importedBy.slice(0, 30).forEach((p) => out.push(`- ${p}`));
    }
    const tests = story.importedBy.filter((p) =>
      /\.(test|spec|e2e-spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|test|tests)\//.test(
        p,
      ),
    );
    if (tests.length) {
      out.push('', 'Tests to run:');
      tests.forEach((t) => out.push(`- ${t}`));
    }
    return out.join('\n');
  }

  private async findExisting(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const query = str(args.query);
    if (!query) throw new ToolInputError('"query" is required.');
    const { scan } = await this.context(workspaceId, args.repository);
    const data = await this.graph(scan.id);
    const pathById = new Map(data.files.map((f) => [f.id, f.path]));
    const hits = findSymbols(query, data.symbols, pathById, 12);
    if (!hits.length)
      return `Nothing in the repository matches "${query}". It's probably safe to write a new helper; put it next to related code.`;
    return [
      `# Existing code for "${query}"`,
      ...hits.map(
        (h) =>
          `- ${h.qualifiedName} (${h.kind.toLowerCase()}${h.exported ? ', exported' : ''}) in ${h.path}:${h.startLine} · used by ${h.usedBy}`,
      ),
      '',
      'Reuse one of these if it fits instead of writing a new function.',
    ].join('\n');
  }

  private async readCode(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const path = str(args.path)?.replace(/^\.?\//, '');
    if (!path) throw new ToolInputError('"path" is required.');
    const wanted = str(args.symbol);
    const { repo, scan } = await this.context(workspaceId, args.repository);
    const file = await this.prisma.sourceFile.findUnique({
      where: { scanId_path: { scanId: scan.id, path } },
      select: { id: true, loc: true },
    });
    if (!file)
      throw new ToolInputError(
        `${path} isn't in the latest scan (only TypeScript/JavaScript files are mapped). Check the path, or use find_existing.`,
      );
    const symbols = await this.fileSymbols(file.id);
    const text = await this.source(workspaceId, repo, path);

    if (!wanted) {
      const out = [
        `# ${path} · outline (${file.loc} lines of code, ${symbols.length} declarations)`,
        ...outline(symbols, text),
      ];
      if (!symbols.length) out.push('No declarations found in this file.');
      out.push(
        '',
        'read_code with symbol="<name>" returns one of these in full.',
      );
      return out.join('\n');
    }

    const needle = wanted.toLowerCase();
    const candidates = symbols.filter((s) => {
      const q = s.qualifiedName.toLowerCase();
      return (
        q === needle ||
        s.name.toLowerCase() === needle ||
        q.endsWith(`.${needle}`)
      );
    });
    const exact = candidates.filter(
      (s) => s.qualifiedName.toLowerCase() === needle,
    );
    const matches = exact.length ? exact : candidates;
    if (!matches.length) {
      return [
        `No declaration named "${wanted}" in ${path}. It has:`,
        ...outline(symbols, text).slice(0, 40),
      ].join('\n');
    }
    if (matches.length > 1) {
      return [
        `"${wanted}" matches ${matches.length} declarations in ${path}; pass the full name:`,
        ...matches.map(
          (m) => `- ${m.qualifiedName} ${lines(m.startLine, m.endLine)}`,
        ),
      ].join('\n');
    }
    const sym = matches[0];
    const header = `# ${sym.qualifiedName} · ${path} ${lines(sym.startLine, sym.endLine)} · ${sym.kind.toLowerCase()}${sym.usedBy ? ` · used by ${sym.usedBy}` : ''}`;
    if (!text) {
      throw new ToolInputError(
        `Couldn't read ${path} from GitHub right now. Read ${lines(sym.startLine, sym.endLine)} of the file directly.`,
      );
    }
    const size = sym.endLine - sym.startLine + 1;
    if (size <= MAX_SNIPPET_LINES) {
      return [header, numbered(text, sym.startLine, sym.endLine)].join('\n');
    }
    // Too long to quote whole: its members, or its start.
    const members = symbols.filter(
      (s) =>
        s.qualifiedName.startsWith(`${sym.qualifiedName}.`) &&
        s.startLine >= sym.startLine &&
        s.endLine <= sym.endLine,
    );
    if (members.length) {
      return [
        header,
        `${size} lines; its members (read_code with symbol="${sym.qualifiedName}.<member>" for one):`,
        ...outline(members, text),
      ].join('\n');
    }
    return [
      header,
      `${size} lines; the first ${MAX_SNIPPET_LINES - 20}:`,
      numbered(text, sym.startLine, sym.startLine + MAX_SNIPPET_LINES - 21),
      `… read the rest (L${sym.startLine + MAX_SNIPPET_LINES - 20}-${sym.endLine}) from the file directly if you need it.`,
    ].join('\n');
  }

  private async testsFor(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const paths = Array.isArray(args.paths)
      ? args.paths
          .filter((p): p is string => typeof p === 'string' && !!p.trim())
          .slice(0, 50)
      : [];
    if (!paths.length)
      throw new ToolInputError('"paths" needs at least one file path.');
    const { scan } = await this.context(workspaceId, args.repository);
    const data = await this.graph(scan.id);
    const found = testsFor(
      paths,
      data.files.map((f) => f.path),
      data.importers,
    );
    const out = [
      `# Tests for ${paths.length} file${paths.length === 1 ? '' : 's'}`,
    ];
    if (found.unknown.length)
      out.push(
        `Not in the last scan (new or not TypeScript/JavaScript): ${found.unknown.join(', ')}`,
      );
    if (!found.direct.length && !found.indirect.length) {
      out.push(
        'No tests import these files. Consider adding one next to the file you changed.',
      );
      return out.join('\n');
    }
    if (found.direct.length) {
      out.push('', 'Direct (test the file itself):');
      found.direct.forEach((t) => out.push(`- ${t}`));
    }
    if (found.indirect.length) {
      out.push('', 'Indirect (test code that uses it):');
      found.indirect.forEach((t) => out.push(`- ${t.path}  (via ${t.via})`));
    }
    const all = [...found.direct, ...found.indirect.map((t) => t.path)];
    out.push('', 'Run only these, grouped by package:');
    for (const [root, files] of groupByPackage(all)) {
      const rel = files.map((f) => (root ? f.slice(root.length + 1) : f));
      out.push(
        `- ${root || '.'}: npx jest ${rel.join(' ')}   (or: npx vitest run ${rel.join(' ')})`,
      );
    }
    return out.join('\n');
  }

  // ─── data ───────────────────────────────────────────────────────────────

  /** The file's lines at the scanned commit (cached), or null if GitHub can't serve it. */
  private async source(
    workspaceId: string,
    repo: Repository,
    path: string,
  ): Promise<string[] | null> {
    try {
      return (await this.explore.source(workspaceId, repo.id, path)).lines;
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadGatewayException
      )
        return null;
      throw error;
    }
  }

  /** One file's declarations with usage counts, in source order. */
  private async fileSymbols(fileId: string) {
    const symbols = await this.prisma.codeSymbol.findMany({
      where: { fileId },
      orderBy: { startLine: 'asc' },
      select: {
        id: true,
        name: true,
        qualifiedName: true,
        kind: true,
        startLine: true,
        endLine: true,
        exported: true,
      },
    });
    const usage = await this.prisma.symbolEdge.groupBy({
      by: ['toSymbolId'],
      where: { toSymbolId: { in: symbols.map((s) => s.id) } },
      _count: { _all: true },
    });
    const usedBy = new Map(usage.map((u) => [u.toSymbolId, u._count._all]));
    return symbols.map((s) => ({ ...s, usedBy: usedBy.get(s.id) ?? 0 }));
  }

  private async context(
    workspaceId: string,
    repository: unknown,
  ): Promise<{ repo: RepoWithInstallation; scan: Scan }> {
    const repos = await this.prisma.repository.findMany({
      where: { workspaceId, status: RepositoryStatus.ACTIVE },
      include: { installation: true },
    });
    const wanted = str(repository)?.toLowerCase();
    let repo: RepoWithInstallation | undefined;
    if (wanted) {
      repo =
        repos.find((r) => r.id === wanted) ??
        repos.find((r) => r.fullName.toLowerCase() === wanted) ??
        repos.find((r) => r.name.toLowerCase() === wanted);
    } else if (repos.length === 1) {
      repo = repos[0];
    }
    if (!repo) {
      const names = repos.map((r) => r.fullName).join(', ') || 'none connected';
      throw new ToolInputError(
        wanted
          ? `Repository "${repository as string}" isn't connected to this workspace. Available: ${names}.`
          : `Several repositories are connected; pass "repository". Available: ${names}.`,
      );
    }
    const scan = await this.scans.latestSucceeded(repo.id);
    if (!scan)
      throw new ToolInputError(
        `${repo.fullName} has no finished scan yet. Run a scan in Synapse first.`,
      );
    return { repo, scan };
  }

  private async fileStory(
    workspaceId: string,
    repositoryId: string,
    path: string,
  ) {
    try {
      return await this.explore.file(workspaceId, repositoryId, path);
    } catch (error) {
      if (error instanceof NotFoundException)
        throw new ToolInputError(
          `${path} isn't in the latest scan (only TypeScript/JavaScript files are mapped). Check the path, or use find_existing.`,
        );
      throw error;
    }
  }

  /** Files, symbols with usage counts, importers and dead code of one scan. */
  private async graph(scanId: string) {
    const [files, symbols, usage, imports, dead] = await Promise.all([
      this.prisma.sourceFile.findMany({
        where: { scanId },
        select: { id: true, path: true },
      }),
      this.prisma.codeSymbol.findMany({
        where: { scanId },
        select: {
          id: true,
          fileId: true,
          name: true,
          qualifiedName: true,
          kind: true,
          startLine: true,
          endLine: true,
          exported: true,
        },
      }),
      this.prisma.symbolEdge.groupBy({
        by: ['toSymbolId'],
        where: { scanId },
        _count: { _all: true },
      }),
      this.prisma.fileImport.findMany({
        where: { scanId },
        select: { fromFileId: true, toFileId: true },
      }),
      this.prisma.finding.findMany({
        where: { scanId, type: FindingType.DEAD_CODE },
        select: { fileId: true, symbol: { select: { qualifiedName: true } } },
      }),
    ]);
    const pathById = new Map(files.map((f) => [f.id, f.path]));
    const usedBy = new Map(usage.map((u) => [u.toSymbolId, u._count._all]));
    const importers = new Map<string, string[]>();
    for (const imp of imports) {
      const to = pathById.get(imp.toFileId);
      const from = pathById.get(imp.fromFileId);
      if (!to || !from) continue;
      const list = importers.get(to) ?? [];
      list.push(from);
      importers.set(to, list);
    }
    const deadCode = new Map<string, string[]>();
    for (const d of dead) {
      const path = d.fileId ? pathById.get(d.fileId) : undefined;
      if (!path || !d.symbol) continue;
      const list = deadCode.get(path) ?? [];
      list.push(d.symbol.qualifiedName);
      deadCode.set(path, list);
    }
    return {
      files,
      symbols: symbols.map(
        (s): PlanSymbol => ({
          ...s,
          kind: s.kind,
          usedBy: usedBy.get(s.id) ?? 0,
        }),
      ),
      importers,
      deadCode,
    };
  }
}

/** "apps/api/test/x.e2e-spec.ts" → "apps/api"; files outside apps/packages → "". */
function groupByPackage(paths: string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const p of paths) {
    const parts = p.split('/');
    const root =
      parts.length > 2 &&
      ['apps', 'packages', 'services', 'libs', 'workers'].includes(parts[0])
        ? parts.slice(0, 2).join('/')
        : '';
    const list = groups.get(root) ?? [];
    list.push(p);
    groups.set(root, list);
  }
  return groups;
}
