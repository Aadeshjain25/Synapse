export interface PrFileChange {
  filename: string;
  status: string;
  patch?: string;
}

const DOCS =
  /(^|\/)(docs?|documentation)\/|\.(md|mdx|markdown|rst|txt|adoc)$|(^|\/)(LICENSE|CHANGELOG|AUTHORS|CODEOWNERS)(\.\w+)?$/i;
const LOCKFILES =
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|Gemfile\.lock|poetry\.lock|go\.sum|Cargo\.lock|composer\.lock|uv\.lock|Pipfile\.lock)$/;

/** Every added line, with whitespace removed, is a removed line too. */
export function whitespaceOnly(patch: string | undefined): boolean {
  if (!patch) return false;
  const added: string[] = [];
  const removed: string[] = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    const squashed = line.slice(1).replace(/\s+/g, '');
    if (line.startsWith('+')) added.push(squashed);
    else if (line.startsWith('-')) removed.push(squashed);
  }
  const a = added.filter(Boolean).sort().join('\n');
  const r = removed.filter(Boolean).sort().join('\n');
  return a === r;
}

/**
 * Why a PR needs no AI review (null: it does): only docs, only lockfiles,
 * or only formatting (whitespace) changes. Saves the plan's allowance and
 * the bill for PRs a reviewer would wave through.
 */
export function trivialReason(files: PrFileChange[]): string | null {
  if (!files.length) return 'no changed files';
  const kinds = files.map((f) => {
    if (DOCS.test(f.filename)) return 'docs';
    if (LOCKFILES.test(f.filename)) return 'lockfile';
    if (
      f.status !== 'added' &&
      f.status !== 'removed' &&
      whitespaceOnly(f.patch)
    )
      return 'formatting';
    return 'code';
  });
  if (kinds.includes('code')) return null;
  const set = new Set(kinds);
  if (set.size === 1) {
    const only = kinds[0];
    return only === 'docs'
      ? 'only documentation changed'
      : only === 'lockfile'
        ? 'only lockfiles changed'
        : 'only formatting changed';
  }
  return 'only documentation, lockfiles or formatting changed';
}
