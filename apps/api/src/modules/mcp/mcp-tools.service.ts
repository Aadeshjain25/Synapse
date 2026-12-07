import { AsyncLocalStorage } from 'node:async_hooks';

import {
  BadGatewayException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  FindingType,
  RepositoryStatus,
  ScanTrigger,
  type GithubInstallation,
  type Repository,
  type Scan,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { parseHunkRanges, type LineRange } from '../history/patch';
import { changedCodeFlags, type ParsedChange } from '../pr-bot/changed-code';
import { overlaps } from '../pr-bot/pr-analysis';
import { isTestPath } from '../scans/pipeline/cleanup/paths';
import { parseFile } from '../scans/pipeline/graph/parse-file';
import { ExploreService } from '../explore/explore.service';
import { GithubApiError, GithubApiService } from '../github/github-api.service';
import { ScansService } from '../scans/scans.service';
import {
  keyLines,
  lineAt,
  MAX_SNIPPET_LINES,
  numbered,
  outline,
  signatureOf,
} from './code';
import {
  clipText,
  CommitHistoryService,
  formatCommit,
} from './commit-history.service';
import { laterChanges, monthYear, staleNote } from './decision-freshness';
import { applyHunks, parseUnifiedDiff, type DiffFile } from './diff';
import { freshnessNote, type Freshness } from './freshness';
import { buildRepoMap } from './repo-map';
import { argsAt, arityAt, arityProblem } from './call-shape';
import { pastFixNotes, type PastChange } from './past-fixes';
import { recheckFirst } from './recheck';
import {
  formatCommands,
  packageRoots,
  pythonCommands,
  type PackageInfo,
} from './commands';
import { buildVocabulary } from './vocabulary';
import {
  buildPlan,
  expandKeywords,
  findSymbols,
  rerankPatterns,
  testsFor,
  orderTests,
  testCommands,
  type PackageJson,
  isPlanningTask,
  isSettingTask,
  settingsHome,
  tokenize,
  uncoveredWords,
  type PlanSymbol,
} from './plan';
import { PlansService } from '../plans/plans.service';
import { reviewPullRequest } from '../review/engine';
import { flagsFromEnv, limitsFromEnv, modelsFromEnv } from '../review/flags';
import { GithubReviewSource } from '../review/github-source';
import { ReviewLlmService } from '../review/review-llm.service';
import { WorkingTreeSource } from '../review/working-tree-source';

type RepoWithInstallation = Repository & {
  installation: GithubInstallation | null;
};

/** Per-call state: the scan an answer came from and how current it is. */
interface CallState {
  /** The agent's commit (`git rev-parse HEAD`), when it passed one. */
  head?: string;
  repo?: RepoWithInstallation;
  scan?: Scan;
  freshness?: Freshness;
  /** Files changed between the scan and HEAD (or the default branch). */
  changed: Set<string>;
  /** Commit to read changed files at, so quoted code is current. */
  ref: string | null;
}

/** Freshness checks are cached briefly: one GitHub call per minute at most. */
const FRESHNESS_TTL_MS = 60_000;
const HEAD_SHA = /^[0-9a-f]{7,40}$/i;

/** Files whose code plan_change quotes (signature + key lines). */
const PLAN_CODE_FILES = 4;
/** Edit map limits: a few files, the key symbols, the tests that matter. */
const MAP_FILES = 4;
const MAP_SYMBOLS = 3;
const MAP_TESTS = 3;
/** find_existing keeps matches within this share of the best one… */
const FIND_RELATIVE_CUTOFF = 0.6;
/** …and always the top few. */
const FIND_MIN_SHOWN = 3;
/** Tools whose answers quote no code (their footer skips line advice). */
const NO_CODE_TOOLS = new Set(['repo_map', 'tests_for', 'list_repositories']);
/**
 * A pattern to copy is code that does something, or a shared setting applied
 * in several places (CREDENTIAL_LIMIT on two endpoints); not a type, and not
 * a constant read once (a cache TTL).
 */
const isPatternLike = (sym: { kind: string; usedBy: number }) =>
  ['FUNCTION', 'METHOD', 'CLASS'].includes(sym.kind) ||
  (sym.kind === 'VARIABLE' && sym.usedBy >= 2);
const PLAN_CODE_SYMBOLS = 2;
/** plan_change quotes whole functions up to this size, this many lines in total. */
const BRIEF_BODY_MAX = 30;
const BRIEF_BODY_LINES = 90;
/** Caller files whose lines blast_radius quotes. */
const BLAST_CODE_FILES = 10;
/** Unconfirmed decision links longer than this read as "PR edited the file". */
const BROAD_DECISION_LINES = 40;
/** check_change limits: diff size, files parsed for duplicate/loop checks. */
const MAX_DIFF_BYTES = 400_000;
const CHECK_PARSE_FILES = 20;
const CODE_FILE = /\.((c|m)?(t|j)sx?|pyi?)$/;
const JS_LIKE = /\.(c|m)?(t|j)sx?$/;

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
    private readonly github: GithubApiService,
    private readonly plans: PlansService,
    /** review_change: the review engine's model access (paid / free key). */
    @Optional() private readonly reviewLlms?: ReviewLlmService,
  ) {}

  private readonly state = new AsyncLocalStorage<CallState>();
  private readonly freshnessCache = new Map<
    string,
    {
      at: number;
      value: Pick<CallState, 'freshness' | 'ref'> & { changed: string[] };
    }
  >();

  /**
   * Runs one tool. Every answer that came from a scan ends with a line saying
   * which scan, how old, and whether the code moved on since.
   */
  async call(
    workspaceId: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const head = str(args.head);
    if (head && !HEAD_SHA.test(head))
      throw new ToolInputError(
        '"head" should be a commit SHA, e.g. the output of `git rev-parse HEAD`.',
      );
    const state: CallState = { head, changed: new Set(), ref: null };
    const text = await this.state.run(state, () =>
      this.dispatch(workspaceId, name, args),
    );
    if (!state.scan || !state.repo || !state.freshness) return text;
    return `${text}\n\n${freshnessNote({
      sha: state.scan.commitSha,
      branch: state.scan.branch ?? state.repo.defaultBranch,
      scannedAt: state.scan.finishedAt,
      now: new Date(),
      freshness: state.freshness,
      quoted: !NO_CODE_TOOLS.has(name),
    })}`;
  }

  private dispatch(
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
      case 'repo_map':
        return this.repoMap(workspaceId, args);
      case 'show_pattern':
        return this.showPattern(workspaceId, args);
      case 'check_change':
        return this.checkChange(workspaceId, args);
      case 'review_change':
        return this.reviewChange(workspaceId, args);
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
    const strings = (v: unknown) =>
      Array.isArray(v)
        ? v
            .filter((x): x is string => typeof x === 'string' && !!x.trim())
            .slice(0, 20)
        : [];
    const targets = strings(args.targets);
    const terms = strings(args.terms);
    const { repo, scan } = await this.context(workspaceId, args.repository);
    // Counted once the repository resolves, so a typo doesn't cost a brief.
    const overLimit = await this.plans.useBrief(workspaceId);
    if (overLimit) return overLimit;
    const data = await this.graph(scan.id);
    const decisions = await this.prisma.decisionLink.findMany({
      where: {
        decision: { repositoryId: repo.id, status: { not: 'REJECTED' } },
      },
      include: {
        decision: {
          include: { pullRequest: { select: { number: true, title: true } } },
        },
      },
      take: 5000,
    });

    // Past merged PRs and the files they touched: what changes like this one
    // edited before, learned per repository.
    const pastPulls = await this.prisma.pullRequest.findMany({
      where: { repositoryId: repo.id, state: 'MERGED' },
      orderBy: { mergedAt: 'desc' },
      select: { title: true, files: { select: { path: true } } },
      take: 400,
    });
    // …and default-branch commits with their files (repos that commit
    // without PRs). A squash commit "title (#12)" repeats PR 12: skip it.
    const pastCommits = await this.prisma.commitRef.findMany({
      where: { repositoryId: repo.id, NOT: { paths: { isEmpty: true } } },
      orderBy: { committedAt: 'desc' },
      select: { message: true, paths: true },
      take: 400,
    });
    const prNumbers = new Set(
      (
        await this.prisma.pullRequest.findMany({
          where: { repositoryId: repo.id },
          select: { number: true },
        })
      ).map((p) => p.number),
    );
    const history = [
      ...pastPulls.map((p) => ({
        title: p.title,
        paths: p.files.map((f) => f.path).filter((path) => !isTestPath(path)),
      })),
      ...pastCommits
        .filter((c) => {
          const ref = /\(#(\d+)\)\s*$/m.exec(c.message.split('\n')[0]);
          return !ref || !prNumbers.has(Number(ref[1]));
        })
        .map((c) => ({
          title: c.message.split('\n')[0],
          paths: c.paths.filter((path) => !isTestPath(path)),
        })),
    ];
    const plan = buildPlan({
      history,
      task,
      hints,
      targets,
      terms,
      files: data.files,
      symbols: data.symbols,
      decisions: decisions.map((l) => ({
        fromTitle:
          !!l.decision.pullRequest &&
          l.decision.summary.trim() === l.decision.pullRequest.title.trim(),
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

    // Edit tasks get a short map (where to go); the agent opens those lines
    // to edit them anyway, so quoting whole functions would be paid twice.
    // Planning and questions get the full brief: there it replaces reading.
    const compact =
      args.detail === 'map' ||
      (args.detail !== 'full' && !isPlanningTask(task));
    const out: string[] = compact
      ? [
          `# Edit map: ${task}`,
          `${repo.fullName} at ${scan.commitSha?.slice(0, 7) ?? 'latest scan'} · confidence: ${plan.confidence}`,
          plan.confidence === 'low'
            ? `Weak match: check these files fit before relying on them. If they don't, call plan_change once more with this repo's own words for the task in "terms" (see the vocabulary in the server instructions).`
            : "Open only the line ranges below (Read with offset/limit); don't search for code listed here.",
          '',
        ]
      : [
          `# Plan: ${task}`,
          `Repository ${repo.fullName} at ${scan.commitSha?.slice(0, 7) ?? 'latest scan'} · confidence: ${plan.confidence} · keywords: ${plan.keywords.join(', ') || '(none)'}`,
          '',
        ];
    if (!plan.files.length) {
      out.push(
        'No files clearly match this task. Call plan_change once more with this repo\'s own words for it in "terms" (see the vocabulary in the server instructions), or the files you know in "paths".',
      );
      return out.join('\n');
    }

    // Quote the signature and the lines that mention the task for the top
    // files, so the agent can plan without opening them.
    const code = new Map<
      string,
      { lines: string[] | null; live: boolean; at: Map<string, LineSpan> }
    >();
    await Promise.all(
      plan.files.slice(0, PLAN_CODE_FILES).map(async (f) => {
        const { lines: text, live } = await this.liveSource(
          workspaceId,
          repo,
          f.path,
        );
        code.set(f.path, {
          lines: text,
          live,
          at: live && text ? locate(f.path, text) : new Map<string, LineSpan>(),
        });
      }),
    );

    // The functions most likely to change, in full (within a budget), with
    // their callers: what the agent would otherwise open files to find.
    let bodyBudget = BRIEF_BODY_LINES;
    const bodyQuoted = new Set<string>();
    // Task words the quoted code already speaks to; the pattern search uses
    // the rest ("rate limit" in "rate limit the refresh endpoint").
    const covered = new Set<string>();
    const quotedIds: string[] = [];
    for (const f of plan.files.slice(0, PLAN_CODE_FILES))
      for (const sym of f.symbols.slice(0, PLAN_CODE_SYMBOLS))
        if (sym.kind !== 'CLASS') quotedIds.push(sym.id);
    const callerRows = quotedIds.length
      ? await this.prisma.symbolEdge.findMany({
          where: { toSymbolId: { in: quotedIds } },
          select: {
            toSymbolId: true,
            line: true,
            fromSymbol: {
              select: { startLine: true, file: { select: { path: true } } },
            },
          },
          take: 500,
        })
      : [];

    out.push(
      compact
        ? '## Where to change'
        : '## Files to touch (most relevant first)',
    );
    const shownFiles = compact ? plan.files.slice(0, MAP_FILES) : plan.files;
    shownFiles.forEach((f, i) => {
      const quoted = code.get(f.path);
      const changed = this.changedSinceScan(f.path);
      out.push(
        compact
          ? `${i + 1}. ${f.path}${f.entry ? '  ← entry point' : ''}${changed ? (quoted?.live ? '  (changed since scan; lines are current)' : '  (changed since scan; re-check lines)') : ''}`
          : `${i + 1}. ${f.path}${f.entry ? '  ← entry point' : ''}  [${f.matched.join(', ')}${f.dependents ? `; imported by ${f.dependents}` : ''}]${changed ? (quoted?.live ? '  (changed since scan: lines below are current)' : '  (changed since scan: re-check lines)') : ''}`,
      );
      const text = quoted?.lines ?? null;
      const symbols = compact ? f.symbols.slice(0, MAP_SYMBOLS) : f.symbols;
      symbols.forEach((scanned, k) => {
        const span = quoted?.live
          ? quoted.at.get(scanned.qualifiedName)
          : undefined;
        if (quoted?.live && !span) {
          out.push(`   - ${scanned.qualifiedName} (no longer in this file)`);
          return;
        }
        const sym = span ? { ...scanned, ...span } : scanned;
        out.push(
          compact
            ? `   - ${sym.qualifiedName} ${lines(sym.startLine, sym.endLine)}`
            : `   - ${sym.qualifiedName} ${lines(sym.startLine, sym.endLine)} (${sym.kind.toLowerCase()}${sym.usedBy ? `, used by ${sym.usedBy}` : ''})`,
        );
        if (!text || k >= PLAN_CODE_SYMBOLS) return;
        const size = sym.endLine - sym.startLine + 1;
        // A class's body is its members, already listed on their own.
        if (
          sym.kind !== 'CLASS' &&
          size <= BRIEF_BODY_MAX &&
          size <= bodyBudget
        ) {
          bodyBudget -= size;
          bodyQuoted.add(sym.qualifiedName);
          for (const w of tokenize(
            `${sym.qualifiedName} ${text.slice(sym.startLine - 1, sym.endLine).join(' ')}`,
          ))
            covered.add(w);
          if (!compact)
            out.push(
              numbered(text, sym.startLine, sym.endLine)
                .split('\n')
                .map((l) => `       ${l}`)
                .join('\n'),
            );
        } else if (!compact) {
          out.push(
            `       ${sym.startLine}: ${signatureOf(text, sym.startLine)}`,
          );
          if (sym.kind !== 'CLASS')
            for (const key of keyLines(
              text,
              sym.startLine,
              sym.endLine,
              plan.keywords,
            ))
              out.push(`       ${key.line}: ${key.text}`);
        }
        const callers = callerRows
          .filter(
            (e) =>
              e.toSymbolId === scanned.id &&
              // Same-file uses matter for a constant or a renamed symbol.
              (e.fromSymbol.file.path !== f.path ||
                scanned.kind === 'VARIABLE' ||
                plan.named.includes(scanned.id)),
          )
          .map(
            (e) =>
              `${e.fromSymbol.file.path}:${e.line ?? e.fromSymbol.startLine}`,
          );
        // Named in the task (a rename): every use, so nothing is missed.
        const shown = plan.named.includes(scanned.id) ? 30 : compact ? 3 : 4;
        if (callers.length)
          out.push(
            `       ${shown > 4 ? 'every use (update all of them)' : compact ? 'callers' : 'callers (update them if the signature changes)'}: ${callers.slice(0, shown).join(', ')}${callers.length > shown ? ` +${callers.length - shown} more` : ''}`,
          );
      });
      for (const d of f.decisions) {
        if (compact && !d.confirmed) continue;
        out.push(
          `   - why: "${d.summary}"${d.startLine ? ` ${lines(d.startLine, d.endLine)}` : ''}${d.pullRequest ? ` (PR #${d.pullRequest})` : ''}${d.confirmed ? ' [confirmed]' : ''}`,
        );
      }
    });
    out.push('');

    if (plan.reuse.length && !compact) {
      out.push('## Reuse before writing new code');
      for (const r of plan.reuse) {
        out.push(
          `- ${r.qualifiedName} in ${r.path}:${r.startLine} (used by ${r.usedBy})`,
        );
      }
      out.push('');
    }
    const guardrails = compact
      ? plan.guardrails
          .filter((g) => /^(Keep:|Not the same)/.test(g))
          .slice(0, 3)
      : plan.guardrails;
    if (guardrails.length) {
      out.push(
        compact ? "## Don't break" : "## Guardrails (don't break these)",
      );
      guardrails.forEach((g) => out.push(`- ${g}`));
      out.push('');
    }
    // How the codebase already does this kind of thing, so the change
    // follows the house pattern on the first try.
    // Prefer an example used in the very files the change touches (e.g. the
    // rate limit already applied to login, next to the refresh endpoint).
    const planPaths = new Set(plan.files.map((f) => f.path));
    // "Make X configurable": the pattern is how this codebase reads settings.
    const settings = isSettingTask(task)
      ? await this.settingsSection(
          workspaceId,
          repo,
          scan.id,
          plan,
          data,
          compact,
        ).catch(
          () => null, // an extra; never fail the brief over it
        )
      : null;
    if (settings) out.push(...settings, '');
    const uncovered = uncoveredWords(plan.keywords, covered);
    // Stay in the same app as the change: a UI <Label> is no pattern for an
    // API change.
    const appOf = (p: string) => p.split('/').slice(0, 2).join('/');
    const planApps = new Set(plan.files.map((f) => appOf(f.path)));
    // First choice: an example already in the files being changed that
    // matches what the task adds (CREDENTIAL_LIMIT next to the refresh
    // endpoint), so the change copies its own neighbour.
    const uncoveredSet = new Set(uncovered);
    const planFileIds = new Map(
      data.files
        .filter((f) => plan.files.slice(0, 3).some((pf) => pf.path === f.path))
        .map((f) => [f.id, f.path]),
    );
    const local = data.symbols
      .filter(
        (sym) =>
          planFileIds.has(sym.fileId) &&
          sym.usedBy > 0 &&
          sym.kind !== 'CLASS' &&
          isPatternLike(sym) &&
          !bodyQuoted.has(sym.qualifiedName),
      )
      .map((sym) => ({
        ...sym,
        path: planFileIds.get(sym.fileId) ?? '',
        overlap: tokenize(sym.name).filter((w) => uncoveredSet.has(w)).length,
      }))
      .filter((sym) => sym.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap || b.usedBy - a.usedBy)[0];
    const mapped = new Set(
      shownFiles.flatMap((f) => f.symbols.map((sym) => sym.id)),
    );
    const pattern = settings
      ? undefined
      : (local ??
        (
          await this.patternCandidates(
            uncovered.length ? uncovered.join(' ') : task,
            data,
          )
        )
          .map((h) => ({
            ...h,
            score:
              h.score +
              (planPaths.has(h.path) || h.callers.some((p) => planPaths.has(p))
                ? 3
                : 0),
          }))
          .sort((a, b) => b.score - a.score)
          .find(
            (h) =>
              h.usedBy > 0 &&
              isPatternLike(h) &&
              !bodyQuoted.has(h.qualifiedName) &&
              // Not code the map already says to change.
              !mapped.has(h.id) &&
              // Two of the task's words, or one plus a link to the change.
              h.score >= 6 &&
              (!planApps.size || planApps.has(appOf(h.path))),
          ));
    if (pattern) {
      const text = await this.source(workspaceId, repo, pattern.path);
      out.push(
        compact
          ? `## Copy this pattern: ${pattern.qualifiedName} (${pattern.path} ${lines(pattern.startLine, pattern.endLine)})`
          : `## Existing pattern to follow: ${pattern.qualifiedName} (${pattern.path}, used by ${pattern.usedBy})`,
      );
      if (text && !compact) {
        const end = Math.min(pattern.endLine, pattern.startLine + 11);
        out.push(numbered(text, pattern.startLine, end));
        if (end < pattern.endLine) out.push('…');
      }
      // …and how it's applied.
      const uses = await this.prisma.symbolEdge.findMany({
        where: { toSymbolId: pattern.id },
        select: {
          line: true,
          fromSymbol: {
            select: { startLine: true, file: { select: { path: true } } },
          },
        },
        take: 20,
      });
      const shown = new Set<string>();
      for (const u of uses) {
        const path = u.fromSymbol.file.path;
        const line = u.line ?? u.fromSymbol.startLine;
        const key = `${path}:${line}`;
        if (shown.has(key) || shown.size >= (compact ? 1 : 2)) continue;
        shown.add(key);
        const callerText = await this.source(workspaceId, repo, path);
        const quoted = lineAt(callerText, line);
        out.push(`used at ${key}${quoted ? `: ${quoted}` : ''}`);
      }
      out.push('');
    }

    const tests = testsFor(
      plan.files.map((f) => f.path),
      data.files.map((f) => f.path),
      data.importers,
    );
    const allTests = [
      ...new Set([...plan.tests, ...tests.direct]),
      ...tests.indirect
        .slice(0, 3)
        .map((t) => `${t.path} (${viaLabel(t.via)})`),
    ];
    if (compact) {
      // Tests for the files on the map, in the map's order: a test for a
      // file the agent wasn't shown is noise.
      const shownPaths = shownFiles.map((f) => f.path);
      const near = testsFor(
        shownPaths,
        data.files.map((f) => f.path),
        data.importers,
      );
      const mapTests = orderTests(
        [
          ...new Set([
            ...near.direct,
            ...near.indirect.slice(0, 3).map((t) => t.path),
          ]),
        ],
        shownPaths,
      );
      // Unit tests only: e2e suites need a database the agent may not have,
      // and failing runs turn into retry loops.
      const isE2e = (t: string) => /\.e2e-spec\.|\.e2e\.|(^|\/)test\//.test(t);
      const unit = mapTests.filter((t) => !isE2e(t)).slice(0, MAP_TESTS);
      const e2e = mapTests.filter(isE2e);
      if (unit.length || e2e.length) {
        out.push('## Tests');
        unit.forEach((t) => out.push(`- ${t}`));
        if (e2e.length)
          out.push(
            `- e2e (only if the test database is running): ${e2e.slice(0, 2).join(', ')}`,
          );
        out.push('');
      }
      out.push(
        'Make the change, run the unit tests above once, then stop. Other Synapse tools only if something here is missing.',
      );
      return out.join('\n');
    }
    if (allTests.length) {
      out.push('## Tests to run (only these)');
      allTests.forEach((t) => out.push(`- ${t}`));
      if (allTests.some((t) => /\.e2e-spec\.|\.e2e\./.test(t)))
        out.push(
          "(e2e tests need the test database; if it isn't running, run the unit tests and the type-check instead of retrying them.)",
        );
      out.push('');
    }
    out.push('## Suggested steps (small, safe changes)');
    plan.steps.forEach((s, i) =>
      out.push(`${i + 1}. ${s.title}: ${s.files.join(', ')}`),
    );
    out.push(
      `${plan.steps.length + 1}. Update the callers listed above if a signature changed, then run only the tests above.`,
      '',
      plan.confidence === 'low'
        ? `Low confidence: the task's words matched this code only weakly. Check that these files fit; if they don't, call plan_change once more with this repo's own words for the task in "terms", then search.`
        : "This brief is complete for starting the task: don't search for or re-read code it quotes until you edit that file. Use other Synapse tools only for something it doesn't cover (why for an odd line, check_change with your diff before finishing).",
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
    type Decision = (typeof story.decisions)[number];
    // A link spanning most of a file usually means "this PR edited the file",
    // not "this is why these lines exist": report those separately.
    const broad = (d: Decision) =>
      d.status !== 'CONFIRMED' &&
      !!d.startLine &&
      (d.endLine ?? d.startLine) - d.startLine + 1 > BROAD_DECISION_LINES;
    const covers = (d: Decision) =>
      !!line &&
      !!d.startLine &&
      d.startLine <= line &&
      (d.endLine ?? d.startLine) >= line;
    const focused = story.decisions.filter((d) => !broad(d));
    const wide = story.decisions.filter(broad);
    const atLine = line ? focused.filter(covers) : focused;
    const elsewhere = line ? focused.filter((d) => !covers(d)) : [];

    // Commit messages explain code that never went through a PR.
    const commitLines: string[] = [];
    if (repo.installation && scan.commitSha && (line || !atLine.length)) {
      const { installationId } = repo.installation;
      if (line) {
        const fresh = this.state.getStore();
        const commit = await this.commits.blameLine(
          installationId,
          repo.owner,
          repo.name,
          fresh?.ref && this.changedSinceScan(path)
            ? fresh.ref
            : scan.commitSha,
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

    // Is each decision still current? Blame its lines today (one GitHub call
    // for the file) and flag later changes that rewrote them.
    const shown = [...atLine, ...elsewhere].slice(0, 12);
    const blame =
      repo.installation &&
      scan.commitSha &&
      shown.some((d) => d.startLine && d.decidedAt)
        ? await this.commits.blameRanges(
            repo.installation.installationId,
            repo.owner,
            repo.name,
            scan.commitSha,
            path,
          )
        : [];
    const currentLines = (d: Decision) => {
      // A symbol name survives line shifts better than stored numbers.
      const sym = d.symbolName
        ? story.symbols.find(
            (x) =>
              x.qualifiedName === d.symbolName ||
              x.qualifiedName.endsWith(`.${d.symbolName}`),
          )
        : undefined;
      if (sym) return { startLine: sym.startLine, endLine: sym.endLine };
      return d.startLine
        ? { startLine: d.startLine, endLine: d.endLine ?? d.startLine }
        : null;
    };
    const pushDecisions = (title: string, list: Decision[]) => {
      if (!list.length) return;
      out.push('', title);
      for (const d of list.slice(0, 6)) {
        const when = monthYear(d.decidedAt);
        out.push(
          `- ${d.summary}${d.startLine ? ` (${lines(d.startLine, d.endLine)})` : ''}${d.pullRequest ? ` · PR #${d.pullRequest}` : ''}${when ? ` · ${when}` : ''}${d.status === 'CONFIRMED' ? ' · confirmed' : ''}`,
        );
        if (d.rationale && d.rationale !== d.summary)
          out.push(`  ${clipText(d.rationale.replace(/\s+/g, ' '), 500)}`);
        if (d.url) out.push(`  ${d.url}`);
        const range = blame.length ? currentLines(d) : null;
        const note = range
          ? staleNote(
              laterChanges(
                {
                  pullRequest: d.pullRequest,
                  decidedAt: d.decidedAt ? new Date(d.decidedAt) : null,
                  ...range,
                },
                blame,
              ),
            )
          : null;
        if (note) out.push(`  ${note}`);
      }
    };
    pushDecisions('## Decisions', atLine);
    if (commitLines.length) out.push('', ...commitLines);
    pushDecisions(
      line
        ? `## Decisions elsewhere in this file (not line ${line})`
        : '## Decisions',
      elsewhere,
    );
    if (wide.length) {
      out.push(
        '',
        '## PRs that changed most of this file (not specific to any line)',
      );
      for (const d of wide.slice(0, 4))
        out.push(
          `- ${d.pullRequest ? `PR #${d.pullRequest} ` : ''}${d.summary}${d.startLine ? ` (${lines(d.startLine, d.endLine)})` : ''}`,
        );
    }
    if (!focused.length && !commitLines.length) {
      const words = story.pullRequests.filter((p) => p.excerpt).slice(0, 3);
      if (words.length) {
        out.push(
          '',
          '## No recorded decision; what the PRs that changed it said',
        );
        for (const pr of words)
          out.push(`- PR #${pr.number} ${pr.title}: ${pr.excerpt}`);
      } else if (!wide.length) {
        out.push(
          '',
          'No recorded decisions, PRs or commit messages for this file. Treat odd-looking code as intentional until you can confirm otherwise.',
        );
      }
    }
    if (story.owners.length) {
      out.push(
        '',
        `Who knows this code: ${story.owners.map((o) => `${o.login} (${o.pullRequests} PR${o.pullRequests === 1 ? '' : 's'})`).join(', ')}`,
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
      const moved = this.changedSinceScan(g.path);
      if (moved) out.push('  (changed since scan: re-check these lines)');
      for (const c of g.calls.slice(0, 10)) {
        const text = moved
          ? ''
          : lineAt(callerCode.get(g.path) ?? null, c.line);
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
    const tests = story.importedBy.filter((p) => isTestPath(p));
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
    // Test code isn't reusable helpers, unless tests are what's asked for.
    const aboutTests = /\b(tests?|specs?|mocks?|fixtures?)\b/i.test(query);
    const found = findSymbols(query, data.symbols, pathById, 24)
      .filter((h) => aboutTests || !isTestPath(h.path))
      .slice(0, 12);
    // Drop the long tail: names sharing one common word with the query.
    const best = found[0]?.score ?? 0;
    const hits = found.filter(
      (h, i) => i < FIND_MIN_SHOWN || h.score >= best * FIND_RELATIVE_CUTOFF,
    );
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
    const changed = this.changedSinceScan(path);
    if (!file && !(changed && CODE_FILE.test(path)))
      throw new ToolInputError(
        `${path} isn't in the latest scan (only TypeScript, JavaScript and Python files are mapped). Check the path, or use find_existing.`,
      );
    const scanned = file ? await this.fileSymbols(file.id) : [];
    const { lines: text, live } = await this.liveSource(
      workspaceId,
      repo,
      path,
    );
    if (!file && !text)
      throw new ToolInputError(
        `${path} changed since the last scan and couldn't be read from GitHub right now. Read it directly.`,
      );
    // Changed since the scan: parse the current version so line ranges are
    // right; usage counts still come from the scan.
    let symbols = scanned;
    if (live && text) {
      const usage = new Map(scanned.map((s) => [s.qualifiedName, s.usedBy]));
      symbols = parseFile(path, text.join('\n')).symbols.map((s) => ({
        id: s.qualifiedName,
        name: s.name,
        qualifiedName: s.qualifiedName,
        kind: s.kind,
        startLine: s.startLine,
        endLine: s.endLine,
        exported: s.exported,
        usedBy: usage.get(s.qualifiedName) ?? 0,
      }));
    }
    const loc =
      live && text ? text.filter((l) => l.trim()).length : (file?.loc ?? 0);
    const freshTag = live ? ' (current version: changed since scan)' : '';

    if (!wanted) {
      const out = [
        `# ${path} · outline (${loc} lines of code, ${symbols.length} declarations)${freshTag}`,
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
    const header = `# ${sym.qualifiedName} · ${path} ${lines(sym.startLine, sym.endLine)} · ${sym.kind.toLowerCase()}${sym.usedBy ? ` · used by ${sym.usedBy}` : ''}${freshTag}`;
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
    const { repo, scan } = await this.context(workspaceId, args.repository);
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
        `Not in the last scan (new, or not TypeScript, JavaScript or Python): ${found.unknown.join(', ')}`,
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
      found.indirect.forEach((t) =>
        out.push(`- ${t.path}  (${viaLabel(t.via)})`),
      );
    }
    const all = [...found.direct, ...found.indirect.map((t) => t.path)];
    out.push('', 'Run only these, grouped by package:');
    for (const [root, files] of groupByPackage(all)) {
      const rel = files.map((f) => (root ? f.slice(root.length + 1) : f));
      const pkg = await this.packageJson(repo, scan.commitSha, root);
      out.push(...testCommands(root, rel, pkg));
    }
    return out.join('\n');
  }

  /** A package's package.json at the scanned commit (null if unreadable). */
  private async packageJson(
    repo: RepoWithInstallation,
    sha: string | null,
    root: string,
  ): Promise<PackageJson | null> {
    if (!sha || !repo.installation) return null;
    try {
      const lines = await this.explore.textAt(
        repo.installation.installationId,
        repo.owner,
        repo.name,
        sha,
        root ? `${root}/package.json` : 'package.json',
      );
      return JSON.parse(lines.join('\n')) as PackageJson;
    } catch {
      return null; // no runner hint; fall back to both common commands
    }
  }

  private async repoMap(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const { repo, scan } = await this.context(workspaceId, args.repository);
    const data = await this.graph(scan.id);
    const map = buildRepoMap({
      name: repo.fullName,
      commit: scan.commitSha,
      files: data.files,
      symbols: data.symbols,
    });
    // How to build and test, before the closing "Next:" line.
    const commands = await this.repoCommands(
      repo,
      scan.commitSha,
      data.files.map((f) => f.path),
    ).catch(() => []); // an extra; never fail the map over it
    map.splice(map.length - 2, 0, ...commands);
    return map.join('\n');
  }

  private async repoCommands(
    repo: RepoWithInstallation,
    sha: string | null,
    paths: string[],
  ): Promise<string[]> {
    if (!sha || !repo.installation) return [];
    const installationId = repo.installation.installationId;
    const read = async (path: string) => {
      try {
        return (
          await this.explore.textAt(
            installationId,
            repo.owner,
            repo.name,
            sha,
            path,
          )
        ).join('\n');
      } catch {
        return null; // missing file: nothing to list
      }
    };
    const packages = (
      await Promise.all(
        packageRoots(paths).map(async (root) => {
          const text = await read(
            root ? `${root}/package.json` : 'package.json',
          );
          if (!text) return null;
          try {
            return { root, ...(JSON.parse(text) as Omit<PackageInfo, 'root'>) };
          } catch {
            return null;
          }
        }),
      )
    ).filter((p): p is PackageInfo => !!p);
    let workflowFiles: { name: string; path: string; type: string }[] = [];
    try {
      workflowFiles = await this.github.getForInstallation<
        { name: string; path: string; type: string }[]
      >(
        installationId,
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/.github/workflows?ref=${sha}`,
      );
    } catch {
      workflowFiles = []; // no CI folder
    }
    const workflows = (
      await Promise.all(
        workflowFiles
          .filter((f) => f.type === 'file' && /\.ya?ml$/.test(f.name))
          .slice(0, 3)
          .map(async (f) => ({
            path: f.path,
            text: (await read(f.path)) ?? '',
          })),
      )
    ).filter((w) => w.text);
    return formatCommands(packages, workflows, pythonCommands(paths));
  }

  private async showPattern(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const query = str(args.query);
    if (!query) throw new ToolInputError('"query" is required.');
    const { repo, scan } = await this.context(workspaceId, args.repository);
    const data = await this.graph(scan.id);
    const hits = await this.patternCandidates(query, data);
    // An example people actually use beats an unused one.
    const best = hits.find((h) => h.usedBy > 0) ?? hits[0];
    if (!best)
      return `No existing code in ${repo.fullName} matches "${query}". There's no house pattern to follow; keep it simple and put it next to related code.`;
    return this.renderPattern(workspaceId, repo, query, best, hits);
  }

  /**
   * Where settings are read, for a "make X configurable" task: the config
   * type the planned files already use, its loader quoted, and the env
   * validation to extend. Null when the repository has no such pattern.
   */
  private async settingsSection(
    workspaceId: string,
    repo: RepoWithInstallation,
    scanId: string,
    plan: ReturnType<typeof buildPlan>,
    data: Awaited<ReturnType<McpToolsService['graph']>>,
    compact = false,
  ): Promise<string[] | null> {
    const planPaths = plan.files.map((f) => f.path);
    const ids = data.files
      .filter((f) => planPaths.includes(f.path))
      .map((f) => f.id);
    if (!ids.length) return null;
    const refs = await this.prisma.symbolEdge.findMany({
      where: {
        scanId,
        fromSymbol: { fileId: { in: ids } },
        toSymbol: { name: { endsWith: 'Config' } },
      },
      select: {
        fromSymbol: { select: { file: { select: { path: true } } } },
        toSymbol: {
          select: {
            id: true,
            name: true,
            kind: true,
            fileId: true,
            startLine: true,
            file: { select: { path: true } },
          },
        },
      },
      take: 200,
    });
    const home = settingsHome(
      planPaths,
      refs.map((r) => ({
        from: r.fromSymbol.file.path,
        to: {
          ...r.toSymbol,
          kind: String(r.toSymbol.kind),
          path: r.toSymbol.file.path,
        },
      })),
    );
    if (!home) return null;
    const out = [
      `## Where settings are read (add the new one here, the same way)`,
      `- ${home.name} in ${home.path} L${home.startLine}`,
    ];
    const loader = data.symbols
      .filter(
        (s) => s.fileId === home.fileId && s.kind === 'FUNCTION' && s.exported,
      )
      .sort(
        (a, b) => Number(b.name === 'default') - Number(a.name === 'default'),
      )[0];
    if (compact && loader)
      out[1] = `- ${home.name} in ${home.path}: add it to the loader ${lines(loader.startLine, loader.endLine)}, like the settings next to it`;
    const text =
      loader && !compact
        ? await this.source(workspaceId, repo, home.path)
        : null;
    if (loader && text) {
      const end = Math.min(loader.endLine, loader.startLine + 24);
      out.push(numbered(text, loader.startLine, end));
      if (end < loader.endLine) out.push('…');
    }
    const pathById = new Map(data.files.map((f) => [f.id, f.path]));
    const schema = data.symbols.find((s) =>
      /^(validationSchema|envSchema|configSchema|envValidation)$/.test(s.name),
    );
    if (schema)
      out.push(
        `- Declare the env var in ${pathById.get(schema.fileId)} (${schema.name} L${schema.startLine}) too.`,
      );
    return out;
  }

  /** Existing code that does what `query` describes, best example first. */
  private async patternCandidates(
    query: string,
    data: Awaited<ReturnType<McpToolsService['graph']>>,
  ) {
    const pathById = new Map(data.files.map((f) => [f.id, f.path]));
    // The query's own words, plus synonyms (rate → throttle, …) at a discount.
    const direct = findSymbols(query, data.symbols, pathById, 20);
    const viaSynonyms = findSymbols(
      expandKeywords(tokenize(query)).join(' '),
      data.symbols,
      pathById,
      20,
    ).map((h) => ({ ...h, score: h.score * 0.7 }));
    const byId = new Map<string, (typeof direct)[number]>();
    for (const h of [...direct, ...viaSynonyms]) {
      const seen = byId.get(h.id);
      if (!seen || seen.score < h.score) byId.set(h.id, h);
    }
    const candidates = [...byId.values()];
    const callerEdges = await this.prisma.symbolEdge.findMany({
      where: { toSymbolId: { in: candidates.map((c) => c.id) } },
      select: {
        toSymbolId: true,
        fromSymbol: { select: { file: { select: { path: true } } } },
      },
      take: 2000,
    });
    const callers = new Map<string, string[]>();
    for (const e of callerEdges) {
      const list = callers.get(e.toSymbolId) ?? [];
      list.push(e.fromSymbol.file.path);
      callers.set(e.toSymbolId, list);
    }
    return rerankPatterns(
      query,
      candidates.map((c) => ({ ...c, callers: callers.get(c.id) ?? [] })),
      callers,
    ).slice(0, 8);
  }

  private async renderPattern(
    workspaceId: string,
    repo: RepoWithInstallation,
    query: string,
    best: Awaited<ReturnType<McpToolsService['patternCandidates']>>[number],
    hits: Awaited<ReturnType<McpToolsService['patternCandidates']>>,
  ): Promise<string> {
    const out = [
      `# How ${repo.fullName} does "${query}"`,
      `Best example: ${best.qualifiedName} (${best.kind.toLowerCase()}, used by ${best.usedBy}) in ${best.path}`,
    ];
    const text = await this.source(workspaceId, repo, best.path);
    if (text) {
      const size = best.endLine - best.startLine + 1;
      const end = size > 40 ? best.startLine + 29 : best.endLine;
      out.push('', 'Definition:', numbered(text, best.startLine, end));
      if (end < best.endLine)
        out.push(`… ${best.endLine - end} more lines (read_code for all).`);
    }

    const edges = await this.prisma.symbolEdge.findMany({
      where: { toSymbolId: best.id },
      select: {
        line: true,
        fromSymbol: {
          select: {
            qualifiedName: true,
            startLine: true,
            file: { select: { path: true } },
          },
        },
      },
      take: 50,
    });
    const seen = new Set<string>();
    const uses = edges.filter((e) => {
      const p = e.fromSymbol.file.path;
      if (seen.has(p) || isTestPath(p)) return false;
      seen.add(p);
      return true;
    });
    if (uses.length) {
      out.push(
        '',
        `Used like this (${edges.length} place${edges.length === 1 ? '' : 's'} in total):`,
      );
      for (const e of uses.slice(0, 3)) {
        const p = e.fromSymbol.file.path;
        const line = e.line ?? e.fromSymbol.startLine;
        const caller = await this.source(workspaceId, repo, p);
        out.push(`- ${p} in ${e.fromSymbol.qualifiedName}:`);
        if (caller)
          out.push(
            numbered(
              caller,
              Math.max(1, line - 2),
              Math.min(caller.length, line + 2),
            ),
          );
        else out.push(`  L${line}`);
      }
    }
    const others = hits.filter((h) => h.id !== best.id).slice(0, 4);
    if (others.length) {
      out.push('', 'Related:');
      others.forEach((h) =>
        out.push(
          `- ${h.qualifiedName} in ${h.path}:${h.startLine} (used by ${h.usedBy})`,
        ),
      );
    }
    return out.join('\n');
  }

  /**
   * review_change: the PR reviewer's engine on an uncommitted diff. Old code
   * is the scanned commit, new code is old + the diff; callers come from
   * the scan's graph. Uses the workspace's AI key rules (private code only
   * on the paid key) and counts as one AI review.
   */
  private async reviewChange(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const diff = typeof args.diff === 'string' ? args.diff : '';
    if (!diff.trim())
      throw new ToolInputError(
        '"diff" is required: pass the output of `git diff` (or `git diff HEAD`).',
      );
    if (diff.length > MAX_DIFF_BYTES)
      throw new ToolInputError(
        `That diff is ${Math.round(diff.length / 1000)} KB; review_change takes up to ${MAX_DIFF_BYTES / 1000} KB. Review a few files at a time (git diff -- <paths>).`,
      );
    const files = parseUnifiedDiff(diff);
    if (!files.length)
      throw new ToolInputError(
        "Couldn't read any files from that diff. Pass unified diff text as printed by `git diff`.",
      );
    const { repo, scan } = await this.context(workspaceId, args.repository);
    if (!this.reviewLlms || !repo.installation || !scan.commitSha)
      return 'AI review is not available for this repository right now.';
    const key = await this.reviewLlms.choose(repo);
    if (!key.ok) return `No AI review: ${key.reason}.`;
    if (!(await this.plans.useAiReview(workspaceId)))
      return "No AI review: this workspace's AI reviews for the month are used up.";
    const inner = new GithubReviewSource(this.github, this.prisma, {
      repositoryId: repo.id,
      installationId: repo.installation.installationId,
      owner: repo.owner,
      name: repo.name,
      base: scan.commitSha,
      head: scan.commitSha,
    });
    const result = await reviewPullRequest({
      pr: { title: str(args.task) ?? 'Local change', files: [] },
      diff: files,
      source: new WorkingTreeSource(inner, files),
      llm: key.llm,
      models: modelsFromEnv(),
      flags: flagsFromEnv(),
      limits: limitsFromEnv(),
    });
    if (!result.findings.length)
      return `No problems found in ${result.stats.reviewedFiles} changed file${result.stats.reviewedFiles === 1 ? '' : 's'}.`;
    return [
      `${result.findings.length} problem${result.findings.length === 1 ? '' : 's'} found:`,
      ...result.findings.map(
        (f) =>
          `- ${f.file}:${f.line} (${f.severity}) ${f.issue}` +
          (f.suggestion ? `\n  Suggested fix: ${f.suggestion}` : ''),
      ),
    ].join('\n');
  }

  private async checkChange(
    workspaceId: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const diff = typeof args.diff === 'string' ? args.diff : '';
    if (!diff.trim())
      throw new ToolInputError(
        '"diff" is required: pass the output of `git diff` (or `git diff HEAD` to include staged changes).',
      );
    if (diff.length > MAX_DIFF_BYTES)
      throw new ToolInputError(
        `That diff is ${Math.round(diff.length / 1000)} KB; check_change takes up to ${MAX_DIFF_BYTES / 1000} KB. Check a few files at a time (git diff -- <paths>).`,
      );
    const files = parseUnifiedDiff(diff);
    if (!files.length)
      throw new ToolInputError(
        "Couldn't read any files from that diff. Pass unified diff text as printed by `git diff`.",
      );
    const { repo, scan } = await this.context(workspaceId, args.repository);
    const data = await this.graph(scan.id);
    const fileByPath = new Map(data.files.map((f) => [f.path, f]));
    const changedPaths = new Set(
      files
        .flatMap((f) => [f.oldPath, f.newPath])
        .filter((p): p is string => !!p),
    );

    const warnings: string[] = [];
    const notes: string[] = [];

    // 1. Code that was there before: removed or re-signed declarations that
    //    are still used outside this change, and decisions it touches.
    const before = files.filter((f) => f.oldPath && fileByPath.has(f.oldPath));
    const touched: { file: DiffFile; ranges: LineRange[] }[] = before.map(
      (f) => ({
        file: f,
        ranges:
          f.status === 'removed'
            ? [{ start: 1, end: Number.MAX_SAFE_INTEGER }]
            : parseHunkRanges(f.patch, 'old'),
      }),
    );
    const symbolsHit = touched.flatMap(({ file, ranges }) => {
      const fileId = fileByPath.get(file.oldPath as string)?.id;
      const addedText = file.added.map((a) => a.text).join('\n');
      return data.symbols
        .filter(
          (s) =>
            s.fileId === fileId && overlaps(ranges, s.startLine, s.startLine),
        )
        .map((s) => {
          const declRemoved = file.removed.some((r) => r.line === s.startLine);
          const stillThere = new RegExp(`\\b${escapeRegExp(s.name)}\\b`).test(
            addedText,
          );
          return {
            sym: s,
            path: file.oldPath as string,
            change:
              file.status === 'removed' || (declRemoved && !stillThere)
                ? ('removed' as const)
                : declRemoved
                  ? ('signature' as const)
                  : null,
          };
        })
        .filter((x) => x.change);
    });
    if (symbolsHit.length) {
      const edges = await this.prisma.symbolEdge.findMany({
        where: { toSymbolId: { in: symbolsHit.map((h) => h.sym.id) } },
        select: {
          toSymbolId: true,
          line: true,
          fromSymbol: {
            select: { startLine: true, file: { select: { path: true } } },
          },
        },
        take: 2000,
      });
      for (const hit of symbolsHit) {
        const callers = edges
          .filter(
            (e) =>
              e.toSymbolId === hit.sym.id &&
              !changedPaths.has(e.fromSymbol.file.path),
          )
          .map(
            (e) =>
              `${e.fromSymbol.file.path}:${e.line ?? e.fromSymbol.startLine}`,
          );
        if (!callers.length) continue;
        const where = `\`${hit.sym.qualifiedName}\` (${hit.path}:${hit.sym.startLine})`;
        if (hit.change === 'signature') {
          const broken = await this.callsThatNoLongerFit(
            workspaceId,
            repo,
            hit,
            touched.find((t) => t.file.oldPath === hit.path)?.file,
            callers,
          );
          if (broken?.length) {
            warnings.push(
              `Changed the parameters of ${where}; ${broken.length} call${broken.length === 1 ? '' : 's'} outside this change no longer fit${broken.length === 1 ? 's' : ''}: ${broken.slice(0, 5).join('; ')}${broken.length > 5 ? ` and ${broken.length - 5} more` : ''}`,
            );
            continue;
          }
        }
        const list = `${callers.slice(0, 5).join(', ')}${callers.length > 5 ? ` and ${callers.length - 5} more` : ''}`;
        warnings.push(
          hit.change === 'removed'
            ? `Removed ${where} is still used outside this change by ${callers.length} call site${callers.length === 1 ? '' : 's'}: ${list}`
            : `Changed the declaration of ${where}; ${callers.length} call site${callers.length === 1 ? '' : 's'} outside this change may need updating: ${list}`,
        );
      }
    }
    const links = await this.prisma.decisionLink.findMany({
      where: {
        path: { in: before.map((f) => f.oldPath as string) },
        decision: { repositoryId: repo.id, status: { not: 'REJECTED' } },
      },
      include: {
        decision: { include: { pullRequest: { select: { number: true } } } },
      },
      take: 200,
    });
    const seenDecisions = new Set<string>();
    for (const l of links) {
      const t = touched.find((x) => x.file.oldPath === l.path);
      if (!t || seenDecisions.has(l.decisionId)) continue;
      if (
        l.startLine &&
        !overlaps(t.ranges, l.startLine, l.endLine ?? l.startLine)
      )
        continue;
      seenDecisions.add(l.decisionId);
      warnings.push(
        `Touches a ${l.decision.status === 'CONFIRMED' ? 'confirmed ' : ''}decision: "${l.decision.summary}" (${l.path}${l.startLine ? ` ${lines(l.startLine, l.endLine)}` : ''}${l.decision.pullRequest ? `, PR #${l.decision.pullRequest.number}` : ''}). Make sure it still holds.`,
      );
    }

    // Bugs cluster: remind the agent what was fixed before in these files.
    const changedBefore = touched.map(({ file, ranges }) => {
      const fileId = fileByPath.get(file.oldPath as string)?.id;
      return {
        path: file.oldPath as string,
        functions: data.symbols
          .filter(
            (s) =>
              s.fileId === fileId && overlaps(ranges, s.startLine, s.endLine),
          )
          .map((s) => s.name),
      };
    });
    if (changedBefore.length) {
      const paths = changedBefore.map((c) => c.path);
      const [commitsHere, prFiles] = await Promise.all([
        this.prisma.commitRef.findMany({
          where: { repositoryId: repo.id, paths: { hasSome: paths } },
          orderBy: { committedAt: 'desc' },
          select: { message: true, paths: true, committedAt: true },
          take: 300,
        }),
        this.prisma.pullRequestFile.findMany({
          where: {
            repositoryId: repo.id,
            path: { in: paths },
            pullRequest: { mergedAt: { not: null } },
          },
          orderBy: { pullRequest: { mergedAt: 'desc' } },
          select: {
            path: true,
            pullRequest: {
              select: { number: true, title: true, mergedAt: true },
            },
          },
          take: 300,
        }),
      ]);
      const byPr = new Map<number, PastChange>();
      for (const f of prFiles) {
        const pr = byPr.get(f.pullRequest.number) ?? {
          title: f.pullRequest.title,
          paths: [],
          pr: f.pullRequest.number,
          at: f.pullRequest.mergedAt ?? undefined,
        };
        pr.paths.push(f.path);
        byPr.set(f.pullRequest.number, pr);
      }
      // Squash merges show up twice (PR + its commit): keep the PR.
      const prTitles = new Set([...byPr.values()].map((p) => p.title));
      const history: PastChange[] = [
        ...byPr.values(),
        ...commitsHere
          .map((c) => ({
            title: c.message.split('\n')[0],
            paths: c.paths,
            at: c.committedAt,
          }))
          .filter((c) => !prTitles.has(c.title.replace(/ \(#\d+\)$/, ''))),
      ];
      history.sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
      warnings.push(...pastFixNotes(changedBefore, history, 3));
    }

    // 2. What the change adds: rebuild each new file (scanned version + diff),
    //    parse it, and run the PR bot's checks.
    const parsed: ParsedChange[] = [];
    const skipped: string[] = [];
    const candidates = files
      .filter(
        (f) =>
          f.newPath &&
          f.status !== 'removed' &&
          CODE_FILE.test(f.newPath) &&
          !f.newPath.endsWith('.d.ts'),
      )
      .slice(0, CHECK_PARSE_FILES);
    await Promise.all(
      candidates.map(async (f) => {
        const path = f.newPath as string;
        let content: string[] | null = null;
        if (f.status === 'added') content = f.added.map((a) => a.text);
        else if (f.oldPath && fileByPath.has(f.oldPath)) {
          // The diff is against the agent's HEAD: rebuild on that version.
          const { lines: base } = await this.liveSource(
            workspaceId,
            repo,
            f.oldPath,
          );
          content = base ? applyHunks(base, f.patch) : null;
        }
        if (!content) {
          if (f.oldPath && fileByPath.has(f.oldPath)) skipped.push(path);
          return;
        }
        parsed.push({
          path,
          ranges:
            f.status === 'added'
              ? [{ start: 1, end: Number.MAX_SAFE_INTEGER }]
              : parseHunkRanges(f.patch, 'new'),
          analysis: parseFile(path, content.join('\n')),
        });
      }),
    );
    const flags = await changedCodeFlags(this.prisma, scan.id, parsed);
    for (const flag of flags) warnings.push(flag.message);
    if (skipped.length)
      notes.push(
        `Couldn't apply the diff to the scanned version of ${skipped.join(', ')} (your branch moved on since the last scan), so duplicate and loop checks skipped ${skipped.length === 1 ? 'it' : 'them'}.`,
      );
    if (parsed.length && !flags.some((f) => f.kind === 'duplicate'))
      notes.push('No added function duplicates an existing one.');
    if (parsed.length && !flags.some((f) => f.kind === 'n_plus_one'))
      notes.push(
        'No database or network calls inside loops in the added code.',
      );
    if (before.length && !symbolsHit.length)
      notes.push('No existing declaration was removed or re-declared.');

    // 3. Where a bug most likely hides: the changed functions worth a second look.
    const usedByKey = new Map(
      data.symbols.map((x) => [`${x.fileId}#${x.qualifiedName}`, x.usedBy]),
    );
    const recheck = recheckFirst(
      parsed,
      (path, name) => usedByKey.get(`${fileByPath.get(path)?.id}#${name}`) ?? 0,
    );

    // 4. Tests.
    const found = testsFor(
      [...changedPaths].filter((p) => fileByPath.has(p)),
      data.files.map((f) => f.path),
      data.importers,
    );
    const newTests = files
      .filter((f) => f.status === 'added' && f.newPath && isTestPath(f.newPath))
      .map((f) => f.newPath as string);

    const added = files.reduce((n, f) => n + f.added.length, 0);
    const removed = files.reduce((n, f) => n + f.removed.length, 0);
    const out = [
      `# Check: ${files.length} file${files.length === 1 ? '' : 's'}, +${added} −${removed} (against scan ${scan.commitSha?.slice(0, 7) ?? 'latest'})`,
    ];
    if (warnings.length) {
      out.push('', `## Needs attention (${warnings.length})`);
      warnings.slice(0, 15).forEach((w) => out.push(`- ${w}`));
    } else {
      out.push('', 'Nothing needs attention.');
    }
    if (recheck.length) {
      out.push('', '## Re-read these before finishing');
      recheck.forEach((r) =>
        out.push(
          `- \`${r.name}\` (${r.path}:${r.line}): ${r.changed} line${r.changed === 1 ? '' : 's'} changed${r.usedBy ? `, used in ${r.usedBy} place${r.usedBy === 1 ? '' : 's'}` : ''}`,
        ),
      );
    }
    if (notes.length) {
      out.push('', '## Checked');
      notes.forEach((x) => out.push(`- ${x}`));
    }
    const tests = [...new Set([...found.direct, ...newTests])];
    if (tests.length || found.indirect.length) {
      out.push('', '## Run these tests');
      tests.forEach((t) => out.push(`- ${t}`));
      found.indirect
        .slice(0, 8)
        .forEach((t) => out.push(`- ${t.path} (${viaLabel(t.via)})`));
    } else {
      out.push('', 'No tests cover these files; consider adding one.');
    }
    const unknownFiles = files.filter(
      (f) =>
        f.status !== 'added' &&
        f.oldPath &&
        !fileByPath.has(f.oldPath) &&
        CODE_FILE.test(f.oldPath),
    );
    if (unknownFiles.length)
      out.push(
        '',
        `Not in the last scan: ${unknownFiles.map((f) => f.oldPath).join(', ')}`,
      );
    return out.join('\n');
  }

  /**
   * For a re-declared TS/JS function: the call sites (outside the change)
   * whose argument count the new signature no longer accepts. Null when it
   * can't tell (not TS/JS, source unavailable, signature not found).
   */
  private async callsThatNoLongerFit(
    workspaceId: string,
    repo: RepoWithInstallation,
    hit: { sym: { name: string; startLine: number }; path: string },
    file: DiffFile | undefined,
    callers: string[],
  ): Promise<string[] | null> {
    if (!file || !JS_LIKE.test(hit.path)) return null;
    // The diff is against the agent's HEAD: rebuild on that version.
    const { lines: base } = await this.liveSource(workspaceId, repo, hit.path);
    if (!base) return null;
    const before = arityAt(
      hit.path,
      base.join('\n'),
      hit.sym.name,
      hit.sym.startLine,
    );
    const after = arityAt(
      file.newPath ?? hit.path,
      (applyHunks(base, file.patch) ?? []).join('\n'),
      hit.sym.name,
      hit.sym.startLine,
      200,
    );
    if (!before || !after) return null;
    const broken: string[] = [];
    const texts = new Map<string, string | null>();
    for (const site of callers.slice(0, 20)) {
      const [path, lineText] = [
        site.slice(0, site.lastIndexOf(':')),
        site.slice(site.lastIndexOf(':') + 1),
      ];
      if (!JS_LIKE.test(path)) continue;
      if (!texts.has(path)) {
        if (texts.size >= 8) continue;
        texts.set(
          path,
          (await this.source(workspaceId, repo, path))?.join('\n') ?? null,
        );
      }
      const text = texts.get(path);
      if (!text) continue;
      const passed = argsAt(path, text, hit.sym.name, Number(lineText));
      if (passed === null) continue;
      const problem = arityProblem(before, after, passed);
      if (problem) broken.push(`${site} ${problem}`);
    }
    return broken;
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

  /** scan id → vocabulary text (a scan never changes, so this never goes stale). */
  private readonly vocabularyCache = new Map<string, string>();

  /**
   * The workspace's repository vocabulary for the MCP handshake: real names
   * the agent's own model maps the task onto. Empty when nothing is scanned.
   */
  async vocabulary(workspaceId: string): Promise<string> {
    const repos = await this.prisma.repository.findMany({
      where: { workspaceId, status: RepositoryStatus.ACTIVE },
      orderBy: { fullName: 'asc' },
      take: 3,
    });
    const parts: string[] = [];
    for (const repo of repos) {
      const scan = await this.scans.latestSucceeded(repo.id);
      if (!scan) continue;
      let text = this.vocabularyCache.get(scan.id);
      if (text === undefined) {
        const data = await this.graph(scan.id);
        text = buildVocabulary(repo.fullName, data.files, data.symbols);
        if (this.vocabularyCache.size > 200) this.vocabularyCache.clear();
        this.vocabularyCache.set(scan.id, text);
      }
      parts.push(text);
    }
    return parts.join('\n\n');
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
    const state = this.state.getStore();
    if (state && !state.scan) {
      state.repo = repo;
      state.scan = scan;
      await this.checkFreshness(state, repo, scan);
    }
    return { repo, scan };
  }

  /**
   * Compares the scanned commit with the agent's HEAD (or, without one, the
   * default branch): which files changed since, so they can be read fresh.
   * If the default branch moved on, a rescan is queued.
   */
  private async checkFreshness(
    state: CallState,
    repo: RepoWithInstallation,
    scan: Scan,
  ): Promise<void> {
    const scanned = scan.commitSha;
    if (!repo.installation || !scanned) {
      state.freshness = { kind: 'unchecked' };
      return;
    }
    const key = `${repo.id}:${scanned}:${state.head ?? 'branch'}`;
    const hit = this.freshnessCache.get(key);
    if (hit && Date.now() - hit.at < FRESHNESS_TTL_MS) {
      state.freshness = hit.value.freshness;
      state.ref = hit.value.ref;
      state.changed = new Set(hit.value.changed);
      return;
    }
    const { installationId } = repo.installation;
    const against = state.head ? ('head' as const) : ('branch' as const);
    let value: Pick<CallState, 'freshness' | 'ref'> & { changed: string[] };
    try {
      const target =
        state.head ??
        (await this.github.getBranchHeadSha(
          installationId,
          repo.owner,
          repo.name,
          repo.defaultBranch,
        ));
      const same =
        scanned.toLowerCase().startsWith(target.toLowerCase()) ||
        target.toLowerCase().startsWith(scanned.toLowerCase());
      const diff = same
        ? null
        : await this.github.compareCommits(
            installationId,
            repo.owner,
            repo.name,
            scanned,
            target,
          );
      if (!diff || diff.status === 'identical') {
        value = {
          freshness: { kind: 'current', against },
          ref: null,
          changed: [],
        };
      } else if (against === 'head' && diff.status === 'behind') {
        // The agent's HEAD is older than the scan: it hasn't pulled.
        value = {
          freshness: {
            kind: 'head-behind',
            commits: diff.behindBy,
            changed: diff.files,
          },
          ref: target,
          changed: diff.files,
        };
      } else if (against === 'head' && diff.status === 'diverged') {
        value = {
          freshness: {
            kind: 'diverged',
            ahead: diff.aheadBy,
            behind: diff.behindBy,
            changed: diff.files,
          },
          ref: target,
          changed: diff.files,
        };
      } else {
        let rescanQueued = false;
        if (against === 'branch') {
          rescanQueued = await this.scans
            .request(repo.id, ScanTrigger.WEBHOOK)
            .then(() => true)
            .catch(() => false);
        }
        value = {
          freshness: {
            kind: 'behind',
            against,
            commits: diff.aheadBy || diff.behindBy,
            changed: diff.files,
            rescanQueued,
          },
          ref: target,
          changed: diff.files,
        };
      }
    } catch (error) {
      if (!(error instanceof GithubApiError)) throw error;
      value = {
        freshness:
          error.status === 404 && against === 'head'
            ? { kind: 'unknown-head' }
            : { kind: 'unchecked' },
        ref: null,
        changed: [],
      };
    }
    this.freshnessCache.set(key, { at: Date.now(), value });
    if (this.freshnessCache.size > 500) {
      const oldest = this.freshnessCache.keys().next().value;
      if (oldest) this.freshnessCache.delete(oldest);
    }
    state.freshness = value.freshness;
    state.ref = value.ref;
    state.changed = new Set(value.changed);
  }

  /**
   * A file's current lines: read at the agent's HEAD (or the newer branch
   * head) when it changed since the scan, otherwise at the scanned commit.
   */
  private async liveSource(
    workspaceId: string,
    repo: RepoWithInstallation,
    path: string,
  ): Promise<{ lines: string[] | null; live: boolean }> {
    const state = this.state.getStore();
    if (state?.ref && state.changed.has(path) && repo.installation) {
      try {
        const lines = await this.explore.textAt(
          repo.installation.installationId,
          repo.owner,
          repo.name,
          state.ref,
          path,
        );
        return { lines, live: true };
      } catch (error) {
        if (!(error instanceof BadGatewayException)) throw error;
        return { lines: null, live: false };
      }
    }
    return { lines: await this.source(workspaceId, repo, path), live: false };
  }

  /** Whether `path` changed between the scan and HEAD / the branch head. */
  private changedSinceScan(path: string): boolean {
    return this.state.getStore()?.changed.has(path) ?? false;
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
          `${path} isn't in the latest scan (only TypeScript, JavaScript and Python files are mapped). Check the path, or use find_existing.`,
        );
      throw error;
    }
  }

  /** Files, symbols with usage counts, importers and dead code of one scan. */
  private async graph(scanId: string) {
    const [files, symbols, usage, imports, dead] = await Promise.all([
      this.prisma.sourceFile.findMany({
        where: { scanId },
        select: { id: true, path: true, loc: true },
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
          words: true,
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
      symbols: symbols.map((s): PlanSymbol => ({
        ...s,
        kind: s.kind,
        usedBy: usedBy.get(s.id) ?? 0,
      })),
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

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const viaLabel = (via: string) =>
  via.startsWith('name matches') ? via : `via ${via}`;

interface LineSpan {
  startLine: number;
  endLine: number;
}

/** Current line ranges of a file's declarations, by qualified name. */
function locate(path: string, text: string[]): Map<string, LineSpan> {
  return new Map(
    parseFile(path, text.join('\n')).symbols.map((s) => [
      s.qualifiedName,
      { startLine: s.startLine, endLine: s.endLine },
    ]),
  );
}
