import Link from "next/link";

import { Logo } from "@/components/brand/logo";

export function SiteFooter() {
  return (
    <footer className="border-t border-zinc-900">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-10 text-[13px] text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2">
          <Logo className="text-base text-foreground" />
          <span>Ask your codebase anything. © 2026 Synapse</span>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-6">
          <Link href="/#security" className="hover:text-foreground">
            Security
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
          <Link href="/#access" className="hover:text-foreground">
            Early access
          </Link>
          <Link href="/login" className="hover:text-foreground">
            Sign in
          </Link>
        </nav>
      </div>
    </footer>
  );
}
