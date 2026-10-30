"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, Mail } from "lucide-react";

import { startNavigationProgress } from "@/components/app/navigation-progress";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ME_QUERY_KEY, useMe } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { authApi } from "@/lib/auth";
import { safeNextPath } from "@/lib/redirect";

function codeError(e: unknown): string {
  if (!(e instanceof ApiError))
    return "Something went wrong. Please try again.";
  if (e.status === 429) return "Too many tries. Wait a minute and try again.";
  if (e.message === "code_expired")
    return "That code has expired or had too many wrong tries. Send a new one.";
  if (e.message === "code_invalid")
    return "That code isn't right. Check the email and try again.";
  return e.message;
}

/** After a password sign-up: type the 6-digit code we emailed. */
export function VerifyEmailForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const queryClient = useQueryClient();
  const { data: me, isPending } = useMe();
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (isPending) return;
    if (me === null) router.replace(`/login?next=${encodeURIComponent(next)}`);
    else if (me && me.emailVerified !== false) router.replace(next);
  }, [isPending, me, next, router]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await authApi.verifyEmail(code);
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      startNavigationProgress();
      router.replace(next);
    } catch (e) {
      setError(codeError(e));
      setPending(false);
    }
  }

  async function resend() {
    setResending(true);
    setError(null);
    setResent(false);
    try {
      await authApi.resendEmailCode();
      setResent(true);
    } catch (e) {
      setError(codeError(e));
    } finally {
      setResending(false);
    }
  }

  async function switchEmail() {
    await authApi.logout().catch(() => undefined);
    queryClient.setQueryData(ME_QUERY_KEY, null);
    router.replace("/signup");
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Mail className="size-5" aria-hidden />
        </span>
        <h1 className="text-3xl font-semibold tracking-tight">
          Check your email
        </h1>
        <p className="text-sm text-muted-foreground">
          We sent a 6-digit code to{" "}
          <span className="font-medium text-foreground">
            {me?.email ?? "your email"}
          </span>
          . Type it below to finish creating your account.
        </p>
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden />
            <span>{error}</span>
          </Alert>
        )}
        {resent && !error && (
          <Alert>
            <CheckCircle2 aria-hidden />
            <span>A new code is on its way. It works for 15 minutes.</span>
          </Alert>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="code">Code</Label>
          <Input
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            maxLength={7}
            autoFocus
            className="text-center font-mono text-lg tracking-[0.4em]"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
          />
        </div>
        <Button
          type="submit"
          size="lg"
          disabled={pending || code.replace(/\s/g, "").length !== 6}
        >
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Verify email
        </Button>
      </form>

      <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
        <p>
          No email? Check spam, or{" "}
          <button
            type="button"
            onClick={resend}
            disabled={resending}
            className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-60"
          >
            {resending ? "sending…" : "send a new code"}
          </button>
          .
        </p>
        <button
          type="button"
          onClick={switchEmail}
          className="underline-offset-4 hover:underline"
        >
          Use a different email
        </button>
      </div>
    </div>
  );
}
