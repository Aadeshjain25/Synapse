import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CodeSymbolKind,
  InstallationStatus,
  Plan,
  RepositoryStatus,
  RepositoryVisibility,
  ScanStatus,
  ScanTrigger,
  type Repository,
  type Scan,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import {
  GithubApiService,
  PUBLIC_INSTALLATION_ID,
} from '../github/github-api.service';
import { ExploreService } from '../explore/explore.service';
import { McpToolsService, ToolInputError } from '../mcp/mcp-tools.service';
import { INTERRUPTED_AFTER_MS, ScansService } from '../scans/scans.service';
import {
  HISTORY_STALE_MS,
  HistorySyncService,
} from '../history/history-sync.service';
import {
  engineConfidence,
  isOverviewQuestion,
  normalizeQuestion,
  parseCandidates,
  buildFlowPrompt,
  namedFunctions,
  preferDefinitions,
  type Candidate,
  type CheckResult,
  type CheckedPick,
  type Definition,
} from './answer-check';
import {
  AnswerCheckService,
  type CheckOptions,
  type CheckStatus,
} from './answer-check.service';
import { PlansService } from '../plans/plans.service';
import { isDemoPath, isTestPath } from '../scans/pipeline/cleanup/paths';
import { questionKind, subjectOf, stepsOnLines } from './question-kind';

/** A traced flow: at most this many steps, this many calls deep. */
const FLOW_MAX_STEPS = 12;
const FLOW_MAX_DEPTH = 3;
/** Steps up the callers to find where a flow starts. */
const FLOW_CLIMB = 2;
/** Words too common to pick a starting function by. */
const FLOW_STOP = new Set([
  'code',
  'data',
  'thing',
  'things',
  'work',
  'does',
  'user',
  'when',
  'there',
  'this',
  'that',
  'what',
  'with',
  'from',
  'into',
  'gets',
]);

/** The workspace that owns every public repo page's repository and scans. */
export const PUBLIC_WORKSPACE_SLUG = 'public-repos';
/** A public repo is rescanned when someone opens it after this long. */
export const PUBLIC_RESCAN_AFTER_MS = 24 * 60 * 60_000;
/** GitHub reports size in KB; skip repositories bigger than this outright. */
const MAX_REPO_KB = 150 * 1024;
/**
 * New public repositories scanned per day, across all visitors
 * (PUBLIC_NEW_REPOS_PER_DAY; raise it for a launch).
 */
export const NEW_REPOS_PER_DAY = Math.max(
  1,
  Number(process.env.PUBLIC_NEW_REPOS_PER_DAY ?? 300) || 300,
);

/**
 * Popular repositories worth scanning before a launch, so the first visitors
 * get instant answers. Too-big ones are skipped by `open` itself.
 */
export const POPULAR_REPOS = [
  'pallets/flask',
  'expressjs/express',
  'fastify/fastify',
  'honojs/hono',
  'fastapi/fastapi',
  'psf/requests',
  'encode/httpx',
  'pallets/click',
  'colinhacks/zod',
  'sindresorhus/ky',
  'axios/axios',
  'koajs/koa',
  'nestjs/nest',
  'trpc/trpc',
  'vercel/swr',
  'TanStack/query',
  'vitejs/vite',
  'remix-run/react-router',
  'tiangolo/sqlmodel',
  'langchain-ai/langchainjs',
];

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

export interface PublicRepoState {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  htmlUrl: string | null;
  /** queued/running while the first scan runs; ready once one succeeded. */
  status: 'queued' | 'running' | 'ready' | 'failed';
  error: string | null;
  scannedAt: string | null;
  commitSha: string | null;
  /**
   * PR history (the "why") is read after the code: false while it still
   * loads. Code answers, Cleanup and Files work before it's done.
   */
  historyReady: boolean;
}

export interface AskAnswer {
  /**
   * change: where to work (edit map); overview: the whole repo (repo map);
   * flow: a traced call path; tests / cleanup / history: from those tools.
   */
  kind: 'change' | 'overview' | 'flow' | 'tests' | 'cleanup' | 'history';
  /** The engine's answer as Markdown (always there). */
  markdown: string;
  confidence: 'high' | 'medium' | 'low';
  ai: {
    /** checked = AI read the code; limit/off/error = engine-only answer. */
    status: CheckStatus;
    notSure: boolean;
    summary: string;
    picks: CheckedPick[];
  };
}

export interface PublicRepoSummary {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  scannedAt: string | null;
}

/**
 * Public repo pages: anyone can open asksynapse.in/github/owner/name, no
 * account needed. Repositories live in one system workspace and are scanned
 * through GITHUB_PUBLIC_TOKEN (see PUBLIC_INSTALLATION_ID), so the regular
 * scan pipeline, history sync and tools work unchanged. Every visitor shares
 * the same scan; it's refreshed at most once a day.
 */
@Injectable()
export class PublicReposService {
  private readonly logger = new Logger(PublicReposService.name);
  private workspace: { id: string; installationId: string } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
    private readonly scans: ScansService,
    private readonly tools: McpToolsService,
    private readonly explore: ExploreService,
    private readonly checker: AnswerCheckService,
    private readonly plans: PlansService,
    private readonly history: HistorySyncService,
  ) {}

  /**
   * "Where would I change X?": the engine's edit map, then (while today's free
   * AI checks last) Gemini picks the snippets that really answer it. The
   * response says which happened, so the page never passes a guess as fact.
   */
  async ask(
    owner: string,
    name: string,
    question: string,
    viewerId?: string,
  ): Promise<AskAnswer> {
    const ai = await this.aiOptions(viewerId);
    const kind = questionKind(question, isOverviewQuestion);
    if (kind === 'overview') return this.overview(owner, name, question, ai);
    if (kind === 'cleanup') return this.cleanupAnswer(owner, name);
    if (kind === 'tests' || kind === 'history') {
      const answer = await this.toolAnswer(owner, name, question, kind);
      if (answer) return answer;
    }
    if (kind === 'flow') {
      const answer = await this.flow(owner, name, question, ai);
      if (answer) return answer;
    }
    const markdown = await this.tool(owner, name, 'plan_change', {
      task: question,
      detail: 'map',
    });
    const confidence = engineConfidence(markdown);
    const candidates = parseCandidates(markdown);
    const repo = await this.repo(owner, name);
    const scan = await this.scans.latestSucceeded(repo.id);
    const key = `${repo.id}:${scan?.commitSha ?? ''}:${normalizeQuestion(question)}`;
    const { status, result } = await this.checker.check(
      key,
      question,
      candidates,
      async (path) =>
        (await this.explore.source(repo.workspaceId, repo.id, path)).lines,
      ai,
    );
    const shown =
      result && scan
        ? await this.withDefinitions(
            repo,
            scan.id,
            question,
            result,
            candidates,
          )
        : result;
    return {
      kind: 'change',
      markdown,
      confidence,
      ai: {
        status,
        notSure: shown?.notSure ?? false,
        summary: shown?.summary ?? '',
        picks: shown?.picks ?? [],
      },
    };
  }

  /**
   * The answer names a function (convertPostDataToHoppBody): show where it's
   * defined, not the line that calls it, focused on the report's words for
   * a bug report. Definitions come from the scanned graph, files the engine
   * ranked first; any failure keeps the answer as the model gave it.
   */
  private async withDefinitions(
    repo: Repository,
    scanId: string,
    question: string,
    result: CheckResult,
    candidates: Candidate[],
  ): Promise<CheckResult> {
    if (result.notSure) return result;
    const names = namedFunctions(
      [result.summary, ...result.picks.map((p) => p.why)].join('\n'),
    ).slice(0, 8);
    if (!names.length) return result;
    try {
      const rows = await this.prisma.codeSymbol.findMany({
        where: {
          scanId,
          kind: { in: [CodeSymbolKind.FUNCTION, CodeSymbolKind.METHOD] },
          OR: [{ name: { in: names } }, { qualifiedName: { in: names } }],
        },
        select: {
          name: true,
          qualifiedName: true,
          startLine: true,
          endLine: true,
          file: { select: { path: true } },
        },
        take: 40,
      });
      if (!rows.length) return result;
      const rank = new Map(candidates.map((c, i) => [c.path, i]));
      // Only files the engine ranked or the AI picked: a same-named method
      // elsewhere (CookieJarService.replaceAll for a "replaceAll is not a
      // function" report) is a different function.
      const known = new Set([
        ...candidates.map((c) => c.path),
        ...result.picks.map((p) => p.path),
      ]);
      const definitions: Definition[] = rows
        .filter((r) => known.has(r.file.path))
        .map((r) => ({
          name: r.name,
          qualifiedName: r.qualifiedName,
          path: r.file.path,
          startLine: r.startLine,
          endLine: r.endLine,
        }))
        .sort(
          (a, b) =>
            (rank.get(a.path) ?? 99) - (rank.get(b.path) ?? 99) ||
            a.path.localeCompare(b.path) ||
            a.startLine - b.startLine,
        );
      const sources = new Map<string, string[]>();
      for (const path of [...new Set(definitions.map((d) => d.path))].slice(
        0,
        4,
      ))
        sources.set(
          path,
          (await this.explore.source(repo.workspaceId, repo.id, path)).lines,
        );
      return preferDefinitions(
        question,
        result,
        definitions.filter((d) => sources.has(d.path)),
        sources,
      );
    } catch (error) {
      this.logger.warn(
        `ask ${repo.fullName}: definitions skipped: ${String(error)}`,
      );
      return result;
    }
  }

  /** An engine-only answer (no AI step): tools that answer exactly. */
  private plain(kind: AskAnswer['kind'], markdown: string): AskAnswer {
    return {
      kind,
      markdown,
      confidence: 'high',
      ai: { status: 'off', notSure: false, summary: '', picks: [] },
    };
  }

  /** The files a question is about, from the engine's edit map. */
  private async filesFor(
    owner: string,
    name: string,
    subject: string,
  ): Promise<string[]> {
    if (subject.length < 3) return [];
    const map = await this.tool(owner, name, 'plan_change', {
      task: subject,
      detail: 'map',
    });
    return parseCandidates(map)
      .map((c) => c.path)
      .slice(0, 3);
  }

  /** "What tests cover X?" / "Who changed X?": tests_for or why on X's files. */
  private async toolAnswer(
    owner: string,
    name: string,
    question: string,
    kind: 'tests' | 'history',
  ): Promise<AskAnswer | null> {
    const files = await this.filesFor(owner, name, subjectOf(question));
    if (!files.length) return null;
    if (kind === 'tests') {
      const top = files.slice(0, 2);
      const md = await this.tool(owner, name, 'tests_for', { paths: top });
      return this.plain(
        'tests',
        `## Tests for ${top.map((f) => `\`${f}\``).join(', ')}\n\n${md}`,
      );
    }
    const parts = await Promise.all(
      files.slice(0, 2).map((path) => this.tool(owner, name, 'why', { path })),
    );
    return this.plain('history', parts.join('\n\n'));
  }

  /** "Any dead code / duplicates?": the Cleanup findings, summed up. */
  private async cleanupAnswer(owner: string, name: string): Promise<AskAnswer> {
    const repo = await this.repo(owner, name);
    const findings = await this.explore.findings(repo.workspaceId, repo.id, {});
    const label: Record<string, string> = {
      DEAD_CODE: 'Unused code',
      UNUSED_EXPORT: 'Unused exports',
      DEAD_FILE: 'Unused files',
      DUPLICATE: 'Duplicate logic',
      CALL_IN_LOOP: 'Calls inside loops',
    };
    const counts = new Map<string, number>();
    for (const f of findings) counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
    const lines = [
      findings.length
        ? `## Cleanup: ${findings.length} finding${findings.length === 1 ? '' : 's'}`
        : '## Cleanup: nothing found',
      '',
      ...[...counts].map(([t, n]) => `- ${label[t] ?? t}: ${n}`),
      '',
      ...findings
        .slice(0, 8)
        .map(
          (f, i) =>
            `${i + 1}. ${f.path ?? ''}${f.line ? ` L${f.line}` : ''}: ${f.message}`,
        ),
      '',
      'Open the Cleanup tab for every finding, with the code. In a library, "unused" code can be public API meant for users: check before deleting.',
    ];
    return this.plain('cleanup', lines.join('\n'));
  }

  /**
   * "How does X work? / what happens when…": the engine finds where X starts,
   * the code graph traces what it calls (in order, a few levels deep), and AI
   * explains the steps from that code only.
   */
  private async flow(
    owner: string,
    name: string,
    question: string,
    ai: CheckOptions,
  ): Promise<AskAnswer | null> {
    const repo = await this.repo(owner, name);
    const scan = await this.scans.latestSucceeded(repo.id);
    if (!scan) return null;
    // Where the flow starts: a function named for the question ("saved" →
    // save_session) that does the most (calls the most other code). Then
    // climb to a caller that is also about it, so it begins at the top.
    const words = [
      ...new Set(
        subjectOf(question)
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 4 && !FLOW_STOP.has(w))
          .map((w) => w.replace(/(ed|es|s|ing)$/, '')),
      ),
    ];
    if (!words.length) return null;
    const select = {
      id: true,
      name: true,
      qualifiedName: true,
      startLine: true,
      endLine: true,
      file: { select: { path: true } },
      _count: { select: { outgoing: { where: { kind: 'CALLS' as const } } } },
    };
    const found = (
      await this.prisma.codeSymbol.findMany({
        where: {
          scanId: scan.id,
          kind: { in: ['FUNCTION', 'METHOD'] },
          OR: words.map((w) => ({
            name: { contains: w, mode: 'insensitive' as const },
          })),
        },
        take: 200,
        select,
      })
    ).filter((f) => !isTestPath(f.file.path) && !isDemoPath(f.file.path));
    if (!found.length) return null;
    const named = (n: string) =>
      words.filter((w) => n.toLowerCase().includes(w)).length;
    const score = (f: (typeof found)[number]) =>
      named(f.name) * 10 + Math.min(f._count.outgoing, 10);
    let entry = [...found].sort(
      (a, b) => score(b) - score(a) || a.file.path.localeCompare(b.file.path),
    )[0];
    if (entry._count.outgoing === 0) return null;
    for (let up = 0; up < FLOW_CLIMB; up++) {
      const callers = await this.prisma.symbolEdge.findMany({
        where: { toSymbolId: entry.id, kind: 'CALLS' },
        take: 20,
        select: { fromSymbol: { select } },
      });
      const best = callers
        .map((c) => c.fromSymbol)
        .filter(
          (c) =>
            !isTestPath(c.file.path) &&
            !isDemoPath(c.file.path) &&
            named(c.name) >= named(entry.name) &&
            c._count.outgoing > entry._count.outgoing,
        )
        .sort((a, b) => b._count.outgoing - a._count.outgoing)[0];
      if (!best) break;
      entry = best;
    }

    type Node = {
      id: string;
      qualifiedName: string;
      path: string;
      startLine: number;
      endLine: number;
      depth: number;
    };
    // Depth-first, callees in the order they're called: reads like the code.
    const steps: Node[] = [];
    const seen = new Set<string>();
    const visit = async (node: Omit<Node, 'depth'>, depth: number) => {
      if (steps.length >= FLOW_MAX_STEPS || seen.has(node.id)) return;
      seen.add(node.id);
      steps.push({ ...node, depth });
      if (depth >= FLOW_MAX_DEPTH) return;
      const calls = await this.prisma.symbolEdge.findMany({
        where: { fromSymbolId: node.id, kind: 'CALLS' },
        orderBy: { line: 'asc' },
        take: 6,
        select: {
          toSymbol: {
            select: {
              id: true,
              qualifiedName: true,
              startLine: true,
              endLine: true,
              file: { select: { path: true } },
            },
          },
        },
      });
      for (const { toSymbol: t } of calls) {
        if (isTestPath(t.file.path)) continue;
        await visit(
          {
            id: t.id,
            qualifiedName: t.qualifiedName,
            path: t.file.path,
            startLine: t.startLine,
            endLine: t.endLine,
          },
          depth + 1,
        );
      }
    };
    await visit(
      {
        id: entry.id,
        qualifiedName: entry.qualifiedName,
        path: entry.file.path,
        startLine: entry.startLine,
        endLine: entry.endLine,
      },
      0,
    );

    const markdown = [
      `## How it flows, starting at \`${entry.qualifiedName}\``,
      '',
      ...steps.map(
        (s) =>
          `${'   '.repeat(s.depth)}${s.depth ? '→ ' : ''}\`${s.qualifiedName}\` · ${s.path} L${s.startLine}–${s.endLine}`,
      ),
      '',
      'Traced from the code graph: each arrow is a call, in the order it appears in the code.',
    ].join('\n');

    // The AI sees the traced steps and their code, nothing else.
    const code = await Promise.all(
      steps.slice(0, 8).map(async (s) => {
        const lines = await this.explore
          .source(repo.workspaceId, repo.id, s.path)
          .then((r) => r.lines)
          .catch(() => [] as string[]);
        const body = lines
          .slice(s.startLine - 1, Math.min(s.endLine, s.startLine + 24))
          .join('\n');
        return `### ${s.qualifiedName} (${s.path} L${s.startLine})\n${body}`;
      }),
    );
    const { status, result } = await this.checker.summarize(
      `${repo.id}:${scan.commitSha ?? ''}:flow:${normalizeQuestion(question)}`,
      question,
      `${markdown}\n\n${code.join('\n\n')}`,
      ai,
      buildFlowPrompt,
    );
    return {
      kind: 'flow',
      markdown,
      confidence: steps.length > 1 ? 'high' : 'low',
      ai: {
        status,
        notSure: false,
        summary: stepsOnLines(result?.summary ?? ''),
        picks: [],
      },
    };
  }

  /** "Give me its architecture": the repo map, summed up by AI when it can. */
  private async overview(
    owner: string,
    name: string,
    question: string,
    ai: CheckOptions,
  ): Promise<AskAnswer> {
    const markdown = await this.tool(owner, name, 'repo_map', {});
    const repo = await this.repo(owner, name);
    const scan = await this.scans.latestSucceeded(repo.id);
    const { status, result } = await this.checker.summarize(
      `${repo.id}:${scan?.commitSha ?? ''}:overview`,
      question,
      markdown,
      ai,
    );
    return {
      kind: 'overview',
      markdown,
      confidence: 'high',
      ai: {
        status,
        notSure: false,
        summary: result?.summary ?? '',
        picks: [],
      },
    };
  }

  /**
   * How a question gets its AI check: a signed-in member of a paying (or
   * trialling) workspace uses the paid key, counted on that workspace's
   * month; everyone else the free tier (these repos are public).
   */
  private async aiOptions(viewerId?: string): Promise<CheckOptions> {
    const workspaceId = viewerId
      ? await this.plans.paidAiWorkspace(viewerId)
      : null;
    if (!workspaceId) return { publicCode: true };
    return {
      paid: true,
      publicCode: true,
      charge: () => this.plans.useAiCheck(workspaceId),
    };
  }

  /** Open (and scan if needed) a public repository by its GitHub name. */
  async open(
    owner: string,
    name: string,
    opts: { warm?: boolean } = {},
  ): Promise<PublicRepoState> {
    this.assertName(owner, name);
    const { id: workspaceId, installationId } = await this.publicWorkspace();
    let repo = await this.find(workspaceId, owner, name);

    if (!repo) {
      const gh = await this.github.getPublicRepo(owner, name);
      if (!gh) {
        throw new NotFoundException(
          `${owner}/${name} isn't a public GitHub repository.`,
        );
      }
      if ((gh.size ?? 0) > MAX_REPO_KB) {
        throw new BadRequestException(
          `${gh.full_name} is too big for a free public scan. Sign up to scan bigger repositories.`,
        );
      }
      const today = await this.prisma.repository.count({
        where: {
          workspaceId,
          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
        },
      });
      if (today >= NEW_REPOS_PER_DAY && !opts.warm) {
        throw new HttpException(
          `Lots of people are trying Synapse today, so new repositories are paused until tomorrow. ` +
            `Popular ones like pallets/flask, expressjs/express or fastapi/fastapi are ready right now.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      repo = await this.prisma.repository.upsert({
        where: {
          workspaceId_githubRepoId: {
            workspaceId,
            githubRepoId: String(gh.id),
          },
        },
        update: {
          owner: gh.owner.login,
          name: gh.name,
          fullName: gh.full_name,
          status: RepositoryStatus.ACTIVE,
        },
        create: {
          workspaceId,
          installationId,
          githubRepoId: String(gh.id),
          owner: gh.owner.login,
          name: gh.name,
          fullName: gh.full_name,
          description: gh.description,
          defaultBranch: gh.default_branch,
          visibility: RepositoryVisibility.PUBLIC,
          htmlUrl: gh.html_url,
          // Never comment on someone else's pull requests.
          prBotEnabled: false,
        },
      });
      this.logger.log(`public repo opened: ${repo.fullName}`);
    }

    const latest = await this.latestScan(repo.id);
    const stale =
      !latest ||
      (latest.status === ScanStatus.SUCCEEDED &&
        Date.now() - (latest.finishedAt?.getTime() ?? 0) >
          PUBLIC_RESCAN_AFTER_MS) ||
      latest.status === ScanStatus.FAILED;
    if (stale) await this.scans.request(repo.id, ScanTrigger.MANUAL);
    return this.state(repo);
  }

  /**
   * Scans popular repositories ahead of a launch (admin). Each repo is opened
   * like a visitor would, without the daily cap; failures are reported, not
   * thrown, so one bad name doesn't stop the rest.
   */
  async warm(
    names: string[],
  ): Promise<{ repo: string; status: string; error?: string }[]> {
    const results: { repo: string; status: string; error?: string }[] = [];
    for (const full of names) {
      const [owner = '', name = ''] = full.trim().split('/');
      try {
        const state = await this.open(owner, name, { warm: true });
        results.push({ repo: state.fullName, status: state.status });
      } catch (error) {
        results.push({
          repo: full.trim(),
          status: 'skipped',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  }

  /** Scan status of a repository someone already opened. */
  async status(owner: string, name: string): Promise<PublicRepoState> {
    return this.state(await this.repo(owner, name));
  }

  /**
   * A Synapse tool's answer about a public repository: the same deterministic
   * engine as the MCP server (repo_map, plan_change, find_existing, why,
   * read_code, blast_radius). No AI model runs, so nothing costs per question.
   */
  async tool(
    owner: string,
    name: string,
    tool: PublicTool,
    args: Record<string, unknown>,
  ): Promise<string> {
    const repo = await this.repo(owner, name);
    try {
      return await this.tools.call(repo.workspaceId, tool, {
        ...args,
        repository: repo.fullName,
      });
    } catch (error) {
      if (error instanceof ToolInputError)
        throw new BadRequestException(error.message);
      throw error;
    }
  }

  /** Repositories people explored most recently (ready ones only). */
  async recent(limit = 8): Promise<PublicRepoSummary[]> {
    if (!this.github.publicEnabled) return [];
    const { id } = await this.publicWorkspace();
    const scans = await this.prisma.scan.findMany({
      where: {
        status: ScanStatus.SUCCEEDED,
        repository: { workspaceId: id, status: RepositoryStatus.ACTIVE },
      },
      orderBy: { finishedAt: 'desc' },
      distinct: ['repositoryId'],
      take: limit,
      include: { repository: true },
    });
    return scans.map(({ repository: r, finishedAt }) => ({
      owner: r.owner,
      name: r.name,
      fullName: r.fullName,
      description: r.description,
      scannedAt: finishedAt?.toISOString() ?? null,
    }));
  }

  /** The repository and its workspace, for the explore endpoints. */
  async repo(owner: string, name: string): Promise<Repository> {
    this.assertName(owner, name);
    const { id } = await this.publicWorkspace();
    const repo = await this.find(id, owner, name);
    if (!repo) {
      throw new NotFoundException(
        `Open ${owner}/${name} first: nobody has scanned it yet.`,
      );
    }
    return repo;
  }

  private assertName(owner: string, name: string): void {
    if (!NAME.test(owner) || !NAME.test(name) || /^\.+$/.test(name)) {
      throw new BadRequestException('Use a GitHub repository like owner/name.');
    }
  }

  private find(
    workspaceId: string,
    owner: string,
    name: string,
  ): Promise<Repository | null> {
    return this.prisma.repository.findFirst({
      where: {
        workspaceId,
        fullName: { equals: `${owner}/${name}`, mode: 'insensitive' },
        status: RepositoryStatus.ACTIVE,
      },
    });
  }

  private latestScan(repositoryId: string): Promise<Scan | null> {
    return this.prisma.scan.findFirst({
      where: { repositoryId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async state(repo: Repository): Promise<PublicRepoState> {
    let latest = await this.latestScan(repo.id);
    // The page polls this: a scan whose server died (a deploy) is picked up
    // again here instead of showing "Mapping the code…" forever.
    if (
      latest?.status === ScanStatus.RUNNING &&
      Date.now() - latest.updatedAt.getTime() > INTERRUPTED_AFTER_MS
    ) {
      await this.scans.recoverInterrupted(repo.id);
      latest = await this.latestScan(repo.id);
    }
    // Same for the PR history read after it: a dropped sync starts again.
    if (
      !repo.historySyncedAt &&
      repo.historySyncBeatAt &&
      Date.now() - repo.historySyncBeatAt.getTime() > HISTORY_STALE_MS
    )
      await this.history.recoverInterrupted(repo.id);
    const ready = await this.prisma.scan.findFirst({
      where: { repositoryId: repo.id, status: ScanStatus.SUCCEEDED },
      orderBy: { finishedAt: 'desc' },
    });
    const status: PublicRepoState['status'] = ready
      ? 'ready'
      : latest?.status === ScanStatus.RUNNING
        ? 'running'
        : latest?.status === ScanStatus.FAILED
          ? 'failed'
          : 'queued';
    return {
      owner: repo.owner,
      name: repo.name,
      fullName: repo.fullName,
      description: repo.description,
      htmlUrl: repo.htmlUrl,
      status,
      error: status === 'failed' ? (latest?.error ?? 'The scan failed.') : null,
      scannedAt: ready?.finishedAt?.toISOString() ?? null,
      commitSha: ready?.commitSha ?? null,
      // A sync that failed for good isn't "still loading" either.
      historyReady: !!repo.historySyncedAt || !!repo.historySyncError,
    };
  }

  /** The system workspace and its stand-in installation, created once. */
  private async publicWorkspace(): Promise<{
    id: string;
    installationId: string;
  }> {
    if (this.workspace) return this.workspace;
    if (!this.github.publicEnabled) {
      throw new ServiceUnavailableException(
        'Public repository pages are not enabled on this server.',
      );
    }
    const workspace = await this.prisma.workspace.upsert({
      where: { slug: PUBLIC_WORKSPACE_SLUG },
      update: {},
      create: {
        slug: PUBLIC_WORKSPACE_SLUG,
        name: 'Public repositories',
        plan: Plan.GROWTH,
        trialEndsAt: null,
      },
    });
    const installation = await this.prisma.githubInstallation.upsert({
      where: { installationId: PUBLIC_INSTALLATION_ID },
      update: { status: InstallationStatus.ACTIVE },
      create: {
        workspaceId: workspace.id,
        installationId: PUBLIC_INSTALLATION_ID,
        accountLogin: 'public',
        accountType: 'Public',
      },
    });
    this.workspace = { id: workspace.id, installationId: installation.id };
    return this.workspace;
  }
}

export const PUBLIC_TOOLS = [
  'repo_map',
  'plan_change',
  'find_existing',
  'why',
  'read_code',
  'blast_radius',
  'tests_for',
] as const;
export type PublicTool = (typeof PUBLIC_TOOLS)[number];
