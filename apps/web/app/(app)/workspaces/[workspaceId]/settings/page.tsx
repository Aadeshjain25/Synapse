"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/app/page-header";
import { AccountCard } from "@/components/settings/account-card";
import { AiAgentsCard } from "@/components/settings/ai-agents-card";
import { PlanCard } from "@/components/settings/plan-card";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import { useWorkspace } from "@/hooks/use-workspace";
import type { Membership } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { ROLE_LABEL } from "@/lib/roles";
import { workspaceKeys, workspacesApi } from "@/lib/workspaces";

function GeneralCard({
  membership,
  canEdit,
}: {
  membership: Membership;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(membership.workspaceName);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const trimmed = name.trim();
  const dirty = trimmed !== membership.workspaceName;
  const valid = trimmed.length >= 2 && trimmed.length <= 80;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || !valid) return;
    setPending(true);
    try {
      await workspacesApi.rename(membership.workspaceId, trimmed);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: workspaceKeys.all }),
      ]);
      toast.success("Workspace renamed");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(membership.workspaceId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy the ID.");
    }
  }

  return (
    <Card>
      <div className="flex flex-col gap-1">
        <CardTitle className="text-base">General</CardTitle>
        <CardDescription>
          {canEdit
            ? "The name everyone in this workspace sees."
            : `Only admins can change these settings. Your role: ${ROLE_LABEL[membership.role]}.`}
        </CardDescription>
      </div>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="ws-name">Workspace name</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="ws-name"
              value={name}
              maxLength={80}
              disabled={!canEdit}
              onChange={(e) => setName(e.target.value)}
            />
            {canEdit && (
              <Button
                type="submit"
                disabled={!dirty || !valid || pending}
                className="sm:w-28"
              >
                {pending && <Loader2 className="animate-spin" aria-hidden />}
                Save
              </Button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="ws-slug">Slug</Label>
            <Input
              id="ws-slug"
              value={membership.workspaceSlug}
              readOnly
              disabled
              className="font-mono text-xs"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ws-id">Workspace ID</Label>
            <div className="flex gap-2">
              <Input
                id="ws-id"
                value={membership.workspaceId}
                readOnly
                className="font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Copy workspace ID"
                onClick={copyId}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              </Button>
            </div>
          </div>
        </div>
      </form>
    </Card>
  );
}

function DangerZone({ membership }: { membership: Membership }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [pending, setPending] = useState(false);
  const matches = confirmText === membership.workspaceName;

  async function remove() {
    setPending(true);
    try {
      await workspacesApi.remove(membership.workspaceId);
      queryClient.removeQueries({
        queryKey: workspaceKeys.detail(membership.workspaceId),
      });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      toast.success(`Deleted ${membership.workspaceName}`);
      router.replace("/workspaces");
    } catch (error) {
      toast.error(errorMessage(error));
      setPending(false);
    }
  }

  return (
    <Card className="border-destructive/30">
      <div className="flex flex-col gap-1">
        <CardTitle className="text-base">Delete workspace</CardTitle>
        <CardDescription>
          Permanently deletes the workspace, its repositories, scans and
          invitations. GitHub itself is not changed. This can&apos;t be undone.
        </CardDescription>
      </div>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (pending) return;
          setOpen(next);
          setConfirmText("");
        }}
      >
        <DialogTrigger asChild>
          <Button variant="destructive" className="w-fit">
            Delete workspace
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {membership.workspaceName}?</DialogTitle>
            <DialogDescription>
              Everyone loses access immediately. Type the workspace name to
              confirm.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="confirm-name">
              Type{" "}
              <span className="font-mono text-foreground">
                {membership.workspaceName}
              </span>
            </Label>
            <Input
              id="confirm-name"
              autoComplete="off"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!matches || pending}
              onClick={remove}
            >
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Delete forever
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export default function SettingsPage() {
  const { membership, canAdmin, isOwner } = useWorkspace();
  if (!membership) return null;

  return (
    <>
      <PageHeader title="Settings" description="Manage this workspace." />
      <GeneralCard
        key={membership.workspaceName}
        membership={membership}
        canEdit={canAdmin}
      />
      <PlanCard
        workspaceId={membership.workspaceId}
        workspaceName={membership.workspaceName}
        canManage={canAdmin}
      />
      <AiAgentsCard workspaceId={membership.workspaceId} />
      {isOwner && <DangerZone membership={membership} />}
      <AccountCard />
    </>
  );
}
