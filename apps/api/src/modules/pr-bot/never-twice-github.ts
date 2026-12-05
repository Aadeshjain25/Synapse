import { GithubApiError, GithubApiService } from '../github/github-api.service';
import {
  BLAME_QUERY,
  joinCutHeadline,
  type BlameResult,
} from '../mcp/commit-history.service';
import {
  addedSet,
  checkablePath,
  fileWarnings,
  meaningfulRemoved,
  NEVER_TWICE_DEFAULTS,
  patchLines,
  rankWarnings,
  type FixCommit,
  type NeverTwiceWarning,
} from './never-twice';

/** Files blamed per PR (one GraphQL call each). */
export const NEVER_TWICE_MAX_FILES = 10;

interface PrFile {
  filename: string;
  previous_filename?: string;
  status: string;
  patch?: string;
}

/**
 * Never Twice on a GitHub pull request: blame each changed file at the PR's
 * base (GraphQL, installation token) and warn where the PR removes lines a
 * real bug fix added. Any GitHub error just means no warning for that file.
 */
export async function neverTwiceForPull(
  github: GithubApiService,
  installationId: string,
  owner: string,
  name: string,
  baseSha: string,
  files: PrFile[],
  opts: { maxAgeDays: number; now?: Date },
): Promise<NeverTwiceWarning[]> {
  const added = addedSet(files.map((f) => f.patch));
  const candidates = files
    .filter(
      (f) =>
        f.patch &&
        f.status !== 'added' &&
        checkablePath(f.previous_filename ?? f.filename),
    )
    .map((f) => ({
      file: f,
      oldPath: f.previous_filename ?? f.filename,
      removed: meaningfulRemoved(patchLines(f.patch!).removed, added),
    }))
    .filter((c) => c.removed.length > 0)
    .sort((a, b) => b.removed.length - a.removed.length)
    .slice(0, NEVER_TWICE_MAX_FILES);

  const warnings: NeverTwiceWarning[] = [];
  for (const c of candidates) {
    let data: BlameResult;
    try {
      data = await github.graphqlForInstallation<BlameResult>(
        installationId,
        BLAME_QUERY,
        { owner, name, sha: baseSha, path: c.oldPath },
      );
    } catch (error) {
      if (error instanceof GithubApiError) continue;
      throw error;
    }
    const ranges = data.repository?.object?.blame?.ranges ?? [];
    const blame = new Map<number, FixCommit>();
    const commits = new Map<string, FixCommit>();
    for (const r of c.removed) {
      const range = ranges.find(
        (x) => x.startingLine <= r.line && x.endingLine >= r.line,
      );
      if (!range) continue;
      const k = range.commit;
      let fix = commits.get(k.oid);
      if (!fix) {
        const { headline, body } = joinCutHeadline(
          k.messageHeadline,
          k.messageBody,
        );
        fix = {
          sha: k.oid,
          title: headline,
          body,
          pr: k.associatedPullRequests.nodes[0]?.number ?? null,
          at: k.committedDate ? new Date(k.committedDate) : null,
        };
        commits.set(k.oid, fix);
      }
      blame.set(r.line, fix);
    }
    warnings.push(
      ...fileWarnings(c.file.filename, c.file.patch!, blame, added, {
        maxAgeDays: opts.maxAgeDays,
        maxWarnings: NEVER_TWICE_DEFAULTS.maxWarnings,
        now: opts.now ?? new Date(),
      }),
    );
  }
  return rankWarnings(warnings, NEVER_TWICE_DEFAULTS.maxWarnings);
}
