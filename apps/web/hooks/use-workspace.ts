"use client";

import { useParams } from "next/navigation";

import { useMe } from "@/hooks/use-me";
import { canAdmin, isOwner } from "@/lib/roles";

/**
 * The workspace in the URL plus the signed-in user's membership in it.
 * Only used under /workspaces/[workspaceId], where the layout has already
 * checked the membership exists.
 */
export function useWorkspace() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data: me } = useMe();
  const membership = me?.memberships.find((m) => m.workspaceId === workspaceId);
  return {
    workspaceId,
    me: me ?? null,
    membership,
    role: membership?.role,
    canAdmin: canAdmin(membership?.role),
    isOwner: isOwner(membership?.role),
  };
}
