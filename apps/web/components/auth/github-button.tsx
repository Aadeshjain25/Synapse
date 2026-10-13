import { Github } from "lucide-react";

import { Button } from "@/components/ui/button";
import { GITHUB_LOGIN_URL } from "@/lib/auth";

/** A plain link: the browser must leave the app for GitHub's consent page. */
export function GithubButton({
  label = "Continue with GitHub",
}: {
  label?: string;
}) {
  return (
    <Button asChild variant="outline" size="lg" className="w-full">
      <a href={GITHUB_LOGIN_URL}>
        <Github aria-hidden />
        {label}
      </a>
    </Button>
  );
}

export function OrDivider() {
  return (
    <div className="flex items-center gap-3 font-mono text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      OR
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
