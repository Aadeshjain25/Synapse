"use client";

import { useMe } from "@/hooks/use-me";

/**
 * For public pages: the signed-in user's first workspace, so "Start free"
 * becomes "Open app" and plan buttons go straight to that workspace's
 * Settings instead of sign-up.
 */
export function useSignedIn(): { workspaceId: string } | null {
  const { data: me } = useMe();
  const first = me?.memberships[0];
  return first ? { workspaceId: first.workspaceId } : null;
}
