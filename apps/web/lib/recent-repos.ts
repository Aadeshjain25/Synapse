/**
 * "Your recent repos" on /github: kept in this browser only (localStorage),
 * so nobody sees what anyone else explored. Private mode or blocked storage:
 * every function quietly does nothing and the section stays hidden.
 */

export interface RecentRepo {
  owner: string;
  name: string;
  description: string | null;
  /** When this browser last opened it (ISO). */
  visitedAt: string;
}

const KEY = "synapse.recent-repos";
const MAX = 8;
const EVENT = "synapse:recent-repos";

export function readRecentRepos(): RecentRepo[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list)
      ? (list as RecentRepo[])
          .filter(
            (r) =>
              r && typeof r.owner === "string" && typeof r.name === "string",
          )
          .slice(0, MAX)
      : [];
  } catch {
    return [];
  }
}

function write(list: RecentRepo[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Storage blocked or full: nothing to remember.
  }
}

/** Put a repo first (newest), without duplicates, keeping the last 8. */
export function rememberRepo(repo: Omit<RecentRepo, "visitedAt">): void {
  const key = `${repo.owner}/${repo.name}`.toLowerCase();
  write([
    { ...repo, visitedAt: new Date().toISOString() },
    ...readRecentRepos().filter(
      (r) => `${r.owner}/${r.name}`.toLowerCase() !== key,
    ),
  ]);
}

export function clearRecentRepos(): void {
  try {
    localStorage.removeItem(KEY);
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Nothing stored.
  }
}

/** Re-read when this tab or another tab changes the list. */
export function onRecentReposChange(callback: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) callback();
  };
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}
