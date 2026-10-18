"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  KeyRound,
  Loader2,
  ShieldCheck,
} from "lucide-react";

import { Logo } from "@/components/brand/logo";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/hooks/use-me";
import { GITHUB_LOGIN_URL } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import {
  deniedRedirect,
  oauthApi,
  oauthRequestProblem,
  readOAuthRequest,
} from "@/lib/oauth";
import { savePendingReturn, takePendingReturn } from "@/lib/pending-return";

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

const CAN = [
  "Read your code graph: files, functions, callers and tests",
  "Read the why: decisions from pull requests, reviews and commits",
];
const CANNOT = ["Change, push or delete anything", "See other workspaces"];

/**
 * "Sign in with Synapse": an MCP client (Claude, Cursor…) asks for read-only
 * access to one workspace. The user picks the workspace and approves; the API
 * issues a one-time code and we send the browser back to the app.
 */
export function ConsentView() {
  const params = useSearchParams();
  const req = useMemo(() => readOAuthRequest(params), [params]);
  const problem = oauthRequestProblem(req);
  const { data: me, isPending } = useMe();
  const [workspaceId, setWorkspaceId] = useState("");
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const here = `/oauth/authorize?${params.toString()}`;

  const client = useQuery({
    queryKey: ["oauth-client", req.clientId, req.redirectUri],
    queryFn: () => oauthApi.check(req.clientId, req.redirectUri),
    enabled: !problem,
    retry: false,
  });

  useEffect(() => {
    if (isPending || problem) return;
    // Logged out: remember this page so "Sign in with GitHub" (which returns
    // to /workspaces) can bring the user back. Logged in: forget it.
    if (me === null) savePendingReturn(here);
    else takePendingReturn();
  }, [me, isPending, problem, here]);

  const chosen = workspaceId || me?.memberships[0]?.workspaceId || "";

  async function allow() {
    setBusy("allow");
    setError(null);
    try {
      const { redirectTo } = await oauthApi.approve(req, chosen);
      window.location.assign(redirectTo);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  }

  function deny() {
    setBusy("deny");
    window.location.assign(deniedRedirect(req));
  }

  if (problem || client.isError) {
    return (
      <Shell>
        <span className="flex size-10 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
          <AlertCircle className="size-5" aria-hidden />
        </span>
        <CardTitle>This sign-in link isn&apos;t valid</CardTitle>
        <CardDescription>
          {problem ?? errorMessage(client.error)} Go back to the app and try
          connecting again.
        </CardDescription>
      </Shell>
    );
  }

  if (isPending || client.isPending) {
    return (
      <Shell>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-10 w-full" />
      </Shell>
    );
  }

  const { clientName, redirectHost } = client.data;

  if (!me) {
    return (
      <Shell>
        <span className="flex size-10 items-center justify-center rounded-lg bg-brand/15 text-brand">
          <KeyRound className="size-5" aria-hidden />
        </span>
        <div className="flex flex-col gap-1.5">
          <CardTitle>Sign in to connect {clientName}</CardTitle>
          <CardDescription>
            {clientName} wants read-only access to a Synapse workspace. Sign in
            first; you&apos;ll come right back here to approve it.
          </CardDescription>
        </div>
        <div className="flex flex-col gap-2">
          <Button asChild size="lg">
            <a href={GITHUB_LOGIN_URL}>Continue with GitHub</a>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href={`/login?next=${encodeURIComponent(here)}`}>
              Sign in with email
            </Link>
          </Button>
        </div>
      </Shell>
    );
  }

  if (!me.memberships.length) {
    return (
      <Shell>
        <CardTitle>You&apos;re not in a workspace yet</CardTitle>
        <CardDescription>
          Create a workspace and connect a repository first, then connect{" "}
          {clientName} again.
        </CardDescription>
        <Button asChild>
          <Link href="/workspaces">Go to Synapse</Link>
        </Button>
      </Shell>
    );
  }

  return (
    <Shell>
      <span className="flex size-10 items-center justify-center rounded-lg bg-brand/15 text-brand">
        <ShieldCheck className="size-5" aria-hidden />
      </span>
      <div className="flex flex-col gap-1.5">
        <CardTitle>Connect {clientName} to Synapse</CardTitle>
        <CardDescription>
          Signed in as <span className="text-foreground">{me.email}</span>.
          After you allow it, you&apos;ll go back to{" "}
          <span className="font-medium text-foreground">{redirectHost}</span>.
        </CardDescription>
      </div>

      {me.memberships.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="workspace">Workspace</Label>
          <NativeSelect
            id="workspace"
            value={chosen}
            onChange={(e) => setWorkspaceId(e.target.value)}
          >
            {me.memberships.map((m) => (
              <option key={m.workspaceId} value={m.workspaceId}>
                {m.workspaceName}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-lg border bg-background/40 p-4 text-sm">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            {clientName} will be able to
          </span>
          {CAN.map((c) => (
            <span key={c} className="flex gap-2">
              <Check
                className="mt-0.5 size-4 shrink-0 text-success"
                aria-hidden
              />
              {c}
            </span>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            It can&apos;t
          </span>
          {CANNOT.map((c) => (
            <span key={c} className="text-muted-foreground">
              · {c}
            </span>
          ))}
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <span>{error}</span>
        </Alert>
      )}

      <div className="flex flex-col gap-2">
        <Button size="lg" onClick={allow} disabled={!!busy || !chosen}>
          {busy === "allow" && <Loader2 className="animate-spin" aria-hidden />}
          Allow
        </Button>
        <Button variant="ghost" onClick={deny} disabled={!!busy}>
          Cancel
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        You can disconnect it any time in Settings → AI agents.
      </p>
    </Shell>
  );
}
