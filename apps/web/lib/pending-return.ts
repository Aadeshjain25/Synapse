/**
 * Remembers where to come back to across a sign-in that leaves the app
 * (Sign in with GitHub returns to /workspaces, not to ?next=), e.g. the
 * "Sign in with Synapse" consent page. Session storage only, same tab.
 */
import { safeNextPath } from "./redirect";

const KEY = "synapse.pendingReturn";

export function savePendingReturn(path: string): void {
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // Storage blocked: the ?next= path still works for email sign-in.
  }
}

export function takePendingReturn(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    if (path) sessionStorage.removeItem(KEY);
    return path ? safeNextPath(path, "") || null : null;
  } catch {
    return null;
  }
}
