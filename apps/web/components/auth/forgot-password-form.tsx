"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, KeyRound, Loader2 } from "lucide-react";

import { startNavigationProgress } from "@/components/app/navigation-progress";
import { MIN_PASSWORD_LENGTH } from "@/components/auth/signup-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { authApi } from "@/lib/auth";

function resetError(e: unknown): string {
  if (!(e instanceof ApiError))
    return "Something went wrong. Please try again.";
  if (e.status === 429) return "Too many tries. Wait a minute and try again.";
  if (e.message === "code_expired")
    return "That code has expired or had too many wrong tries. Send a new one.";
  if (e.message === "code_invalid")
    return "That code isn't right. Check the email and try again.";
  return e.message;
}

/** Forgot password: email → 6-digit code + new password → signed in. */
export function ForgotPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [step, setStep] = useState<"email" | "code">("email");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  const passwordTooShort =
    password.length > 0 && password.length < MIN_PASSWORD_LENGTH;

  async function sendCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setPending(true);
    setError(null);
    try {
      await authApi.forgotPassword(email.trim());
      if (step === "code") setResent(true);
      setStep("code");
    } catch (e) {
      setError(resetError(e));
    } finally {
      setPending(false);
    }
  }

  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await authApi.resetPassword({ email: email.trim(), code, password });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      startNavigationProgress();
      router.replace("/workspaces");
    } catch (e) {
      setError(resetError(e));
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <KeyRound className="size-5" aria-hidden />
        </span>
        <h1 className="text-3xl font-semibold tracking-tight">
          Reset your password
        </h1>
        <p className="text-sm text-muted-foreground">
          {step === "email" ? (
            "Enter your account email and we'll send you a 6-digit code."
          ) : (
            <>
              If an account exists for{" "}
              <span className="font-medium text-foreground">{email}</span>, a
              code is on its way. Type it with your new password.
            </>
          )}
        </p>
      </div>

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

      {step === "email" ? (
        <form onSubmit={sendCode} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              autoFocus
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="lg"
            disabled={pending || !email.includes("@")}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Send code
          </Button>
        </form>
      ) : (
        <form onSubmit={reset} className="flex flex-col gap-4" noValidate>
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
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">New password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              aria-invalid={passwordTooShort || undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p
              className={
                passwordTooShort
                  ? "text-xs text-destructive"
                  : "text-xs text-muted-foreground"
              }
            >
              At least {MIN_PASSWORD_LENGTH} characters. You&apos;ll be signed
              out everywhere else.
            </p>
          </div>
          <Button
            type="submit"
            size="lg"
            disabled={
              pending ||
              code.replace(/\s/g, "").length !== 6 ||
              password.length < MIN_PASSWORD_LENGTH
            }
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Set new password
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            No email? Check spam, or{" "}
            <button
              type="button"
              onClick={() => void sendCode()}
              disabled={pending}
              className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-60"
            >
              send a new code
            </button>
            .
          </p>
        </form>
      )}

      <p className="text-center text-sm text-muted-foreground">
        Remembered it?{" "}
        <Link
          href="/login"
          className="text-foreground underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
