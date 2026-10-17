import { Injectable, NotFoundException } from '@nestjs/common';
import {
  FindingType,
  RepositoryStatus,
  type Repository,
  type Scan,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { ExploreService } from '../explore/explore.service';
import { ScansService } from '../scans/scans.service';
import { buildPlan, findSymbols, type PlanSymbol } from './plan';

/** An MCP tool: name, description for the agent, JSON Schema for its input. */
export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const REPOSITORY_ARG = {
  type: 'string',
  description:
    'Repository as "owner/name" (or just "name"). Optional when the workspace has one repository.',
};

export const MCP_TOOLS: McpTool[] = [
  {
    name: 'plan_change',
    title: 'Plan a code change',
    description:
      "Call this BEFORE writing code for a task. Returns the files and line ranges most likely to change, existing functions to reuse instead of writing new ones, past decisions and guardrails not to break, what depends on those files, tests to run, and the task split into small, safe steps. Locations come from Synapse's code graph of the repository, not guesses.",
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description:
            'What you are about to do, in plain words (e.g. "add rate limiting to the refresh token endpoint").',
        },
        repository: REPOSITORY_ARG,
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Files or folders you already know are involved.',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'why',
    title: 'Why is this code like this?',
    description:
      'The reasons behind a file or a specific line: decisions from past pull requests, review comments and reverts (with the PR), the function at that line, and who knows the code. Use it before changing or deleting code that looks odd.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Repo-relative file path.' },
        line: { type: 'number', description: 'Optional line number.' },
        repository: REPOSITORY_ARG,
      },
      required: ['path'],
    },
  },
  {
    name: 'blast_radius',
    title: 'What breaks if this changes',
    description:
      'Every caller (file and line) of a file or one of its functions, the files that import it, and the tests that cover it. Use it before changing a signature or deleting code.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Repo-relative file path.' },
        symbol: {
          type: 'string',
          description: 'Optional function/class/method name in that file.',
        },
        repository: REPOSITORY_ARG,
      },
      required: ['path'],
    },
  },
  {
    name: 'find_existing',
    title: 'Find existing code to reuse',
    description:
      'Search the repository for existing functions, classes and methods by what they do (e.g. "format currency", "get user by id"). Use it before writing a new helper so you reuse instead of duplicating.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What the code should do.' },
        repository: REPOSITORY_ARG,
      },
      required: ['query'],
    },
  },
  {
    name: 'list_repositories',
    title: 'List repositories',
    description:
      'Repositories connected to this Synapse workspace, with when each was last scanned.',
    inputSchema: { type: 'object', properties: {} },
  },
];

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

    out.push('## Files to touch (most relevant first)');
    plan.files.forEach((f, i) => {
      out.push(
        `${i + 1}. ${f.path}  (matched: ${f.matched.join(', ')}${f.dependents ? `; imported by ${f.dependents} file${f.dependents === 1 ? '' : 's'}` : ''})`,
      );
      for (const sym of f.symbols) {
        out.push(
          `   - ${sym.qualifiedName} ${lines(sym.startLine, sym.endLine)} (${sym.kind.toLowerCase()}${sym.usedBy ? `, used by ${sym.usedBy}` : ''})`,
        );
      }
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
      'Line numbers are from the last scan; re-read the files before editing.',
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
    const { repo } = await this.context(workspaceId, args.repository);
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
    const decisions = [...story.decisions].sort((a, b) => {
      const hit = (d: typeof a) =>
        line &&
        d.startLine &&
        d.startLine <= line &&
        (d.endLine ?? d.startLine) >= line
          ? 1
          : 0;
      return hit(b) - hit(a);
    });
    if (decisions.length) {
      out.push('', '## Decisions');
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
      out.push(
        '',
        words.length
          ? '## No recorded decision; what the PRs that changed it said'
          : 'No recorded decisions or PR descriptions for this file. Treat odd-looking code as intentional until you can confirm otherwise.',
      );
      for (const pr of words)
        out.push(`- PR #${pr.number} ${pr.title}: ${pr.excerpt}`);
    }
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
    const out = [
      `# Blast radius of ${path}${symbol ? ` → ${args.symbol as string}` : ''}`,
      places
        ? `${places} call site${places === 1 ? '' : 's'} in ${groups.length} other file${groups.length === 1 ? '' : 's'}:`
        : 'No callers in other files.',
    ];
    for (const g of groups) {
      out.push(`- ${g.path}`);
      for (const c of g.calls.slice(0, 10))
        out.push(`  - L${c.line}: ${c.symbol} → ${c.target}`);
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

  // ─── data ───────────────────────────────────────────────────────────────

  private async context(
    workspaceId: string,
    repository: unknown,
  ): Promise<{ repo: Repository; scan: Scan }> {
    const repos = await this.prisma.repository.findMany({
      where: { workspaceId, status: RepositoryStatus.ACTIVE },
    });
    const wanted = str(repository)?.toLowerCase();
    let repo: Repository | undefined;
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
