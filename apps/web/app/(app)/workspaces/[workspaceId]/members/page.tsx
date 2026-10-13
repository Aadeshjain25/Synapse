"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, MailX, Trash2, UserMinus, Users } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-header";
import { InviteDialog } from "@/components/workspace/invite-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import { useWorkspace } from "@/hooks/use-workspace";
import type { WorkspaceRole } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/format";
import { assignableRoles, canManageMember, ROLE_LABEL } from "@/lib/roles";
import {
  workspaceKeys,
  workspacesApi,
  type Invitation,
  type Member,
} from "@/lib/workspaces";

type Pending =
  | { kind: "remove"; member: Member }
  | { kind: "leave"; member: Member }
  | { kind: "revoke"; invitation: Invitation };

function ListSkeleton() {
  return (
    <ul className="divide-y">
      {Array.from({ length: 3 }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-3.5">
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="h-4 w-48" />
          <Skeleton className="ml-auto h-8 w-28" />
        </li>
      ))}
    </ul>
  );
}

export default function MembersPage() {
  const { workspaceId, me, role, canAdmin } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);

  const members = useQuery({
    queryKey: workspaceKeys.members(workspaceId),
    queryFn: () => workspacesApi.members(workspaceId),
  });
  const invitations = useQuery({
    queryKey: workspaceKeys.invitations(workspaceId),
    queryFn: () => workspacesApi.invitations(workspaceId),
    enabled: canAdmin,
  });

  const refreshMembers = () =>
    queryClient.invalidateQueries({
      queryKey: workspaceKeys.members(workspaceId),
    });

  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: WorkspaceRole }) =>
      workspacesApi.changeRole(workspaceId, userId, role),
    onSuccess: async (member) => {
      toast.success(
        `${member.name ?? member.email} is now ${ROLE_LABEL[member.role].toLowerCase()}`,
      );
      await refreshMembers();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  async function confirmPending() {
    if (!pending) return;
    try {
      if (pending.kind === "revoke") {
        await workspacesApi.revokeInvitation(
          workspaceId,
          pending.invitation.id,
        );
        toast.success(`Revoked the invitation for ${pending.invitation.email}`);
        await queryClient.invalidateQueries({
          queryKey: workspaceKeys.invitations(workspaceId),
        });
      } else {
        await workspacesApi.removeMember(workspaceId, pending.member.userId);
        if (pending.kind === "leave") {
          toast.success("You left the workspace");
          await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
          router.replace("/workspaces");
        } else {
          toast.success(
            `Removed ${pending.member.name ?? pending.member.email}`,
          );
          await refreshMembers();
        }
      }
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  const activeInvitations = invitations.data ?? [];

  return (
    <>
      <PageHeader
        title="Members"
        description="People in this workspace can see its repositories and ask Synapse about them."
        actions={
          canAdmin ? <InviteDialog workspaceId={workspaceId} /> : undefined
        }
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">
          {members.data
            ? `${members.data.length} ${members.data.length === 1 ? "member" : "members"}`
            : "Members"}
        </h2>
        <div className="overflow-hidden rounded-xl border bg-card">
          {members.isPending ? (
            <ListSkeleton />
          ) : members.isError ? (
            <p className="p-6 text-sm text-destructive">
              {errorMessage(members.error)}
            </p>
          ) : (
            <ul className="divide-y">
              {members.data.map((member) => {
                const isSelf = member.userId === me?.id;
                const manageable =
                  !isSelf && !!role && canManageMember(role, member.role);
                return (
                  <li
                    key={member.userId}
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar
                        name={member.name ?? member.email}
                        src={member.avatarUrl}
                      />
                      <div className="flex min-w-0 flex-col leading-tight">
                        <span className="flex items-center gap-2 truncate text-sm font-medium">
                          {member.name ?? member.email.split("@")[0]}
                          {isSelf && <Badge variant="outline">You</Badge>}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {member.email} · joined{" "}
                          {relativeTime(member.joinedAt)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pl-11 sm:pl-0">
                      {manageable && role ? (
                        <NativeSelect
                          aria-label={`Role for ${member.email}`}
                          className="w-32 [&_select]:h-9"
                          value={member.role}
                          disabled={changeRole.isPending}
                          onChange={(e) =>
                            changeRole.mutate({
                              userId: member.userId,
                              role: e.target.value as WorkspaceRole,
                            })
                          }
                        >
                          {assignableRoles(role).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABEL[r]}
                            </option>
                          ))}
                        </NativeSelect>
                      ) : (
                        <Badge
                          variant={
                            member.role === "OWNER" ? "brand" : "default"
                          }
                        >
                          {ROLE_LABEL[member.role]}
                        </Badge>
                      )}
                      {manageable && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-9 text-muted-foreground hover:text-destructive"
                          aria-label={`Remove ${member.email}`}
                          onClick={() => setPending({ kind: "remove", member })}
                        >
                          <UserMinus aria-hidden />
                        </Button>
                      )}
                      {isSelf && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-muted-foreground"
                          onClick={() => setPending({ kind: "leave", member })}
                        >
                          <LogOut aria-hidden />
                          Leave
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {canAdmin && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-muted-foreground">
            Pending invitations
          </h2>
          {invitations.isPending ? (
            <div className="overflow-hidden rounded-xl border bg-card">
              <ListSkeleton />
            </div>
          ) : activeInvitations.length === 0 ? (
            <EmptyState
              icon={<Users />}
              title="No pending invitations"
              description="Invite teammates to explore the codebase with you."
            />
          ) : (
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {activeInvitations.map((invitation) => (
                <li
                  key={invitation.id}
                  className="flex items-center gap-3 px-4 py-3.5"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-dashed text-muted-foreground">
                    <MailX className="size-3.5" aria-hidden />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col leading-tight">
                    <span className="truncate text-sm">{invitation.email}</span>
                    <span className="text-xs text-muted-foreground">
                      {ROLE_LABEL[invitation.role]} · expires{" "}
                      {relativeTime(invitation.expiresAt)}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => setPending({ kind: "revoke", invitation })}
                  >
                    <Trash2 aria-hidden />
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(open) => !open && setPending(null)}
        title={
          pending?.kind === "revoke"
            ? "Revoke invitation?"
            : pending?.kind === "leave"
              ? "Leave this workspace?"
              : "Remove member?"
        }
        description={
          pending?.kind === "revoke"
            ? `The link sent to ${pending.invitation.email} will stop working.`
            : pending?.kind === "leave"
              ? "You'll lose access to its repositories until someone invites you again."
              : `${pending?.member.name ?? pending?.member.email ?? ""} will lose access to this workspace.`
        }
        confirmLabel={
          pending?.kind === "revoke"
            ? "Revoke"
            : pending?.kind === "leave"
              ? "Leave"
              : "Remove"
        }
        onConfirm={confirmPending}
      />
    </>
  );
}
