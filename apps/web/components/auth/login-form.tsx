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
import { authApi, loginErrorMessage } from "@/lib/auth";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import { safeNextPath } from "@/lib/redirect";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(
    loginErrorMessage(params.get("error")),
  );

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await authApi.login({ email, password });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      startNavigationProgress();
      router.replace(safeNextPath(params.get("next")));
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 429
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
        <h1 className="text-3xl font-semibold tracking-tight">Welcome back</h1>
        <p className="text-sm text-muted-foreground">
          Sign in to your workspace.
        </p>
      </div>

      <GithubButton />
      <OrDivider />

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden />
            <span>{error}</span>
          </Alert>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Email</Label>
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
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href={
                email
                  ? `/forgot-password?email=${encodeURIComponent(email)}`
                  : "/forgot-password"
              }
              className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          size="lg"
          disabled={pending || !email || !password}
        >
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Sign in
        </Button>
        <SlowHint active={pending} />
      </form>

      <p className="text-center text-sm text-muted-foreground">
        New to Synapse?{" "}
        <Link
          href={
            params.get("next")
              ? `/signup?next=${encodeURIComponent(params.get("next") ?? "")}`
              : "/signup"
          }
          className="text-foreground underline-offset-4 hover:underline"
        >
          Create an account
        </Link>
      </p>
    </div>
  );
}
