"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { FullScreenLoader } from "@/components/app/full-screen-loader";
import { useMe } from "@/hooks/use-me";

/** /workspaces → open the user's first workspace. */
export default function WorkspacesIndexPage() {
  const { data: me } = useMe();
  const router = useRouter();
  const first = me?.memberships[0];

  useEffect(() => {
    if (first) router.replace(`/workspaces/${first.workspaceId}`);
  }, [first, router]);

  if (me && !first) {
    return (
      <p className="text-muted-foreground">
        You&apos;re not in any workspace yet. Ask a teammate for an invite.
      </p>
    );
  }
  return <FullScreenLoader label="Opening your workspace…" />;
}
