"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2 } from "lucide-react";

import { startNavigationProgress } from "@/components/app/navigation-progress";
import { SlowHint } from "@/components/app/slow-hint";
import { GithubButton, OrDivider } from "@/components/auth/github-button";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api";
import {
  authApi,
  DISPOSABLE_EMAIL_MESSAGE,
  INVITE_ONLY_MESSAGE,
} from "@/lib/auth";
import { safeNextPath } from "@/lib/redirect";
import { ME_QUERY_KEY } from "@/hooks/use-me";

/** Must match the API's SignupDto (MinLength 10). */
export const MIN_PASSWORD_LENGTH = 10;

export function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteOnly, setInviteOnly] = useState(false);

  const passwordTooShort =
    password.length > 0 && password.length < MIN_PASSWORD_LENGTH;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < MIN_PASSWORD_LENGTH) return;
    setPending(true);
    setError(null);
    setInviteOnly(false);
    try {
      const res = await authApi.signup({
        email,
        password,
        name: name.trim() || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      startNavigationProgress();
      // New password accounts confirm their email with a 6-digit code first.
      router.replace(
        res.user.emailVerified === false
          ? `/verify-email?next=${encodeURIComponent(safeNextPath(next))}`
          : safeNextPath(next),
      );
    } catch (e) {
      const blocked = e instanceof ApiError && e.status === 403;
      setInviteOnly(blocked);
      setError(
        blocked
          ? INVITE_ONLY_MESSAGE
          : e instanceof ApiError && e.message === "disposable_email"
            ? DISPOSABLE_EMAIL_MESSAGE
            : e instanceof ApiError && e.status === 409
              ? "An account with this email already exists. Sign in instead."
              : e instanceof ApiError && e.status === 429
                ? "Too many attempts. Wait a minute and try again."
                : e instanceof ApiError
                  ? e.message
                  : "Something went wrong. Please try again.",
      );
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          Create your account
        </h1>
        <p className="text-sm text-muted-foreground">
          Start free. Every new workspace gets the Team plan for 14 days, no
          card needed.
        </p>
      </div>

      <GithubButton label="Sign up with GitHub" />
      <OrDivider />

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden />
            <div className="flex flex-col gap-1.5">
              <span>{error}</span>
              {inviteOnly && (
                <Link
                  href="/#access"
                  className="w-fit font-medium text-foreground underline underline-offset-4"
                >
                  Join the waitlist
                </Link>
              )}
            </div>
          </Alert>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            autoComplete="name"
            placeholder="Your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Work email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={passwordTooShort || undefined}
            aria-describedby="password-hint"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p
            id="password-hint"
            className={
              passwordTooShort
                ? "text-xs text-destructive"
                : "text-xs text-muted-foreground"
            }
          >
            At least {MIN_PASSWORD_LENGTH} characters.
          </p>
        </div>
        <Button
          type="submit"
          size="lg"
          disabled={pending || !email || password.length < MIN_PASSWORD_LENGTH}
        >
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Create account
        </Button>
        <SlowHint active={pending} />
        <p className="text-center text-xs text-muted-foreground">
          By creating an account you agree to our{" "}
          <Link href="/terms" className="underline underline-offset-4">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            Privacy policy
          </Link>
          .
        </p>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}
          className="text-foreground underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
