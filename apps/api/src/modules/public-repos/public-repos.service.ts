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
import { ScansService } from '../scans/scans.service';
import {
  engineConfidence,
  isOverviewQuestion,
  normalizeQuestion,
  parseCandidates,
  type CheckedPick,
} from './answer-check';
import {
  AnswerCheckService,
  type CheckOptions,
  type CheckStatus,
} from './answer-check.service';
import { PlansService } from '../plans/plans.service';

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
}

export interface AskAnswer {
  /** change: where to work (edit map); overview: the whole repo (repo map). */
  kind: 'change' | 'overview';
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
    if (isOverviewQuestion(question))
      return this.overview(owner, name, question, ai);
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
    return {
      kind: 'change',
      markdown,
      confidence,
      ai: {
        status,
        notSure: result?.notSure ?? false,
        summary: result?.summary ?? '',
        picks: result?.picks ?? [],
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
    const latest = await this.latestScan(repo.id);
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
