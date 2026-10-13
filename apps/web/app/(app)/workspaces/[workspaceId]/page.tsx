"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { useMe } from "@/hooks/use-me";

function GithubNotice() {
  const params = useSearchParams();
  if (params.get("github") === "connected") {
    return (
      <Alert className="border-success/40 text-success">
        <CheckCircle2 aria-hidden />
        <span>
          GitHub is connected. Pick the repositories Synapse should read.
        </span>
      </Alert>
    );
  }
  const error = params.get("github_error");
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircle aria-hidden />
        <span>
          Connecting GitHub didn&apos;t work ({error}). Please try again.
        </span>
      </Alert>
    );
  }
  return null;
}

/** Placeholder workspace home. Part 7b adds repositories, members and invites. */
export default function WorkspacePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data: me } = useMe();
  const membership = me?.memberships.find((m) => m.workspaceId === workspaceId);

  if (!me) return null;
  if (!membership) {
    return (
      <Card>
        <CardTitle>Workspace not found</CardTitle>
        <CardDescription>
          It doesn&apos;t exist, or you&apos;re not a member.
        </CardDescription>
        <Button asChild variant="outline" className="w-fit">
          <Link href="/workspaces">Go to my workspace</Link>
        </Button>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Suspense>
        <GithubNotice />
      </Suspense>
      <div className="flex flex-col gap-2">
        <p className="font-mono text-xs text-muted-foreground">
          {membership.workspaceSlug} · {membership.role.toLowerCase()}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {membership.workspaceName}
        </h1>
      </div>
      <Card>
        <CardTitle>
          Welcome{me.name ? `, ${me.name.split(" ")[0]}` : ""}
        </CardTitle>
        <CardDescription>
          You&apos;re signed in. Repositories, members and GitHub connection are
          coming to this page next.
        </CardDescription>
      </Card>
    </div>
  );
}
