/**
 * Repo paths from an eval's command line. Skips pnpm's bare `--` separator,
 * every `--flag value` pair, and the on/off switches named in `switches`
 * (which take no value). Before this, `pnpm eval:x -- repo` dropped the first
 * repo, because it followed `--` and was read as that flag's value.
 */
export function repoArgs(argv: string[], switches: string[] = []): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') continue;
    if (a.startsWith('--')) {
      if (!switches.includes(a)) i++;
      continue;
    }
    out.push(a);
  }
  return out;
}
