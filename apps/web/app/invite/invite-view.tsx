"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2, MailCheck } from "lucide-react";

import { Logo } from "@/components/brand/logo";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ME_QUERY_KEY, useMe } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { authApi } from "@/lib/auth";
import { savePendingInvite, takePendingInvite } from "@/lib/pending-invite";
import { workspacesApi } from "@/lib/workspaces";

type Failure = { title: string; detail: string; signOut?: boolean };

function failureFor(error: unknown): Failure {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 403:
        return {
          title: "This invitation is for a different email",
          detail:
            "Sign out, then sign in (or create an account) with the email address the invitation was sent to.",
          signOut: true,
        };
      case 409:
        return {
          title: "You're already a member",
          detail: "You already belong to this workspace.",
        };
      case 410:
        return {
          title: "This invitation has expired",
          detail:
            "It was already used, revoked, or is too old. Ask the person who invited you for a new link.",
        };
      case 400:
      case 404:
        return {
          title: "This invitation link isn't valid",
          detail: "Check you copied the whole link, or ask for a new one.",
        };
    }
  }
  return {
    title: "Something went wrong",
    detail: "We couldn't accept the invitation. Please try again.",
  };
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 px-6 py-12">
      <Link href="/">
        <Logo />
      </Link>
      <Card className="w-full max-w-md gap-5 p-8">{children}</Card>
    </div>
  );
}

export function InviteView() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me, isPending } = useMe();
  const [accepting, setAccepting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const next = `/invite?token=${encodeURIComponent(token)}`;

  useEffect(() => {
    if (!token || isPending) return;
    // Logged out: remember the token so "Sign in with GitHub" (which returns
    // to /workspaces) can bring the user back here. Logged in: forget it.
    if (me === null) savePendingInvite(token);
    else takePendingInvite();
  }, [token, me, isPending]);

  async function accept() {
    setAccepting(true);
    setFailure(null);
    try {
      const { workspaceId } = await workspacesApi.acceptInvitation(token);
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      router.replace(`/workspaces/${workspaceId}/repositories`);
    } catch (error) {
      setFailure(failureFor(error));
      setAccepting(false);
    }
  }

  async function signOut() {
    try {
      await authApi.logout();
    } finally {
      queryClient.setQueryData(ME_QUERY_KEY, null);
      setFailure(null);
    }
  }

  if (!token) {
    return (
      <Shell>
        <CardTitle>Invitation link missing</CardTitle>
        <CardDescription>
          Open the full link from your invitation, or ask a teammate for a new
          one.
        </CardDescription>
      </Shell>
    );
  }

  if (isPending) {
    return (
      <Shell>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-10 w-full" />
      </Shell>
    );
  }

  if (!me) {
    return (
      <Shell>
        <span className="flex size-10 items-center justify-center rounded-lg bg-brand/15 text-brand">
          <MailCheck className="size-5" aria-hidden />
        </span>
        <div className="flex flex-col gap-1.5">
          <CardTitle>You&apos;ve been invited to Synapse</CardTitle>
          <CardDescription>
            Sign in or create an account with the email address the invitation
            was sent to. You&apos;ll come right back here.
          </CardDescription>
        </div>
        <div className="flex flex-col gap-2">
          <Button asChild size="lg">
            <Link href={`/signup?next=${encodeURIComponent(next)}`}>
              Create an account
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href={`/login?next=${encodeURIComponent(next)}`}>
              I already have an account
            </Link>
          </Button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <span className="flex size-10 items-center justify-center rounded-lg bg-brand/15 text-brand">
        <MailCheck className="size-5" aria-hidden />
      </span>
      <div className="flex flex-col gap-1.5">
        <CardTitle>Join the workspace</CardTitle>
        <CardDescription>
          You&apos;re signed in as{" "}
          <span className="text-foreground">{me.email}</span>. The invitation
          must have been sent to this address.
        </CardDescription>
      </div>
      {failure && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <div className="flex flex-col gap-1">
            <span className="font-medium">{failure.title}</span>
            <span className="text-destructive/90">{failure.detail}</span>
          </div>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        {failure?.signOut ? (
          <Button size="lg" variant="outline" onClick={signOut}>
            Sign out and switch account
          </Button>
        ) : (
          <Button size="lg" onClick={accept} disabled={accepting}>
            {accepting && <Loader2 className="animate-spin" aria-hidden />}
            Accept invitation
          </Button>
        )}
        <Button asChild variant="ghost">
          <Link href="/workspaces">Go to my workspaces</Link>
        </Button>
      </div>
    </Shell>
  );
}
