"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Github } from "lucide-react";

import { Button } from "@/components/ui/button";
import { parseRepoInput, publicRepoPath } from "@/lib/public-repos";
import { cn } from "@/lib/utils";

/** "Paste any GitHub repo": goes to that repository's public page. */
export function RepoSearch({
  autoFocus = false,
  large = false,
  className,
}: {
  autoFocus?: boolean;
  large?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const repo = parseRepoInput(value);
    if (!repo) {
      setError("Paste a GitHub repository, like pallets/flask or its link.");
      return;
    }
    setError(null);
    router.push(publicRepoPath(repo.owner, repo.name));
  }

  return (
    <form
      onSubmit={submit}
      className={cn("flex w-full flex-col gap-2", className)}
    >
      <div
        className={cn(
          "flex items-center gap-2 rounded-2xl border border-white/[0.1] bg-white/[0.04] p-1.5 pl-4 shadow-[0_0_60px_-24px_rgba(139,92,246,0.6)] backdrop-blur-sm transition-colors focus-within:border-brand/60",
          large && "p-2 pl-5",
        )}
      >
        <Github aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          aria-label="GitHub repository"
          autoFocus={autoFocus}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          placeholder="github.com/owner/repo"
          className={cn(
            "min-w-0 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-zinc-500",
            large && "text-base",
          )}
        />
        <Button
          type="submit"
          size={large ? "lg" : "default"}
          className="shrink-0 font-semibold"
        >
          Explore
          <ArrowRight aria-hidden />
        </Button>
      </div>
      {error && (
        <p role="alert" className="pl-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
