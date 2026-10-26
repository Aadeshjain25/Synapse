"use client";

import { useEffect, useState } from "react";
import { Github, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { GITHUB_LOGIN_URL } from "@/lib/auth";

/** A plain link: the browser must leave the app for GitHub's consent page. */
export function GithubButton({
  label = "Continue with GitHub",
}: {
  label?: string;
}) {
  const [pending, setPending] = useState(false);
  // Coming back with the Back button restores this page from the browser's
  // cache, spinner and all: reset it so the button works again.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  return (
    <Button
      asChild
      variant="outline"
      size="lg"
      className="w-full gap-2.5 border-white/15 bg-white/[0.03] font-medium hover:bg-white/[0.08] [&_svg]:size-[18px]"
    >
      <a
        href={GITHUB_LOGIN_URL}
        onClick={() => setPending(true)}
        aria-busy={pending}
      >
        {pending ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <Github aria-hidden strokeWidth={2.25} />
        )}
        {pending ? "Opening GitHub…" : label}
      </a>
    </Button>
  );
}

export function OrDivider() {
  return (
    <div className="flex items-center gap-3 font-mono text-[11px] tracking-widest text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      OR
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
