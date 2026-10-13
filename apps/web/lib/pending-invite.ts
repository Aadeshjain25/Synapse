/**
 * Remembers an invitation token across a sign-in that leaves the app
 * (Sign in with GitHub returns to /workspaces, not to ?next=). Session storage
 * only: it disappears with the tab and is never sent to the server.
 */
const KEY = "synapse.pendingInvite";

export function savePendingInvite(token: string): void {
  try {
    sessionStorage.setItem(KEY, token);
  } catch {
    // Storage blocked (private mode etc.) — the ?next= path still works.
  }
}

export function takePendingInvite(): string | null {
  try {
    const token = sessionStorage.getItem(KEY);
    if (token) sessionStorage.removeItem(KEY);
    return token;
  } catch {
    return null;
  }
}
