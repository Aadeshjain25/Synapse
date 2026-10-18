"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { CreateWorkspaceDialog } from "@/components/app/create-workspace-dialog";
import { FullScreenLoader } from "@/components/app/full-screen-loader";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";
import { takePendingInvite } from "@/lib/pending-invite";
import { takePendingReturn } from "@/lib/pending-return";

/** /workspaces → finish a pending invite or consent, or open the first workspace. */
export default function WorkspacesIndexPage() {
  const { data: me } = useMe();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const first = me?.memberships[0];

  useEffect(() => {
    const invite = takePendingInvite();
    const back = invite ? null : takePendingReturn();
    if (invite) {
      router.replace(`/invite?token=${encodeURIComponent(invite)}`);
    } else if (back) {
      // e.g. the "Sign in with Synapse" consent page, after GitHub sign-in.
      router.replace(back);
    } else if (first) {
      router.replace(`/workspaces/${first.workspaceId}/repositories`);
    }
  }, [first, router]);

  if (me && !first) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center">
        <LogoMark className="size-12" />
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            You&apos;re not in a workspace yet
          </h1>
          <p className="max-w-sm text-sm text-muted-foreground">
            Open the invite link a teammate sent you, or create a workspace of
            your own.
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus aria-hidden />
          Create a workspace
        </Button>
        <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
      </div>
    );
  }
  return <FullScreenLoader label="Opening your workspace…" />;
}
