import Link from "next/link";

import { Logo } from "@/components/brand/logo";

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-white/[0.06]">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-10 text-[13px] text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2">
          <Logo className="text-base text-foreground" />
          <span>Team memory for your codebase. © 2026 Synapse</span>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-6">
          <Link href="/#security" className="hover:text-foreground">
            Security
          </Link>
          <Link href="/docs" className="hover:text-foreground">
            Docs
          </Link>
          <Link href="/guides" className="hover:text-foreground">
            Guides
          </Link>
          <Link href="/pricing" className="hover:text-foreground">
            Pricing
          </Link>
          <Link href="/benchmarks" className="hover:text-foreground">
            Benchmarks
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-foreground">
            Terms
          </Link>
          <Link href="/#access" className="hover:text-foreground">
            Early access
          </Link>
          <Link href="/login" className="hover:text-foreground">
            Sign in
          </Link>
        </nav>
      </div>
      <p
        aria-hidden
        className="pointer-events-none -mb-[0.22em] bg-gradient-to-b from-white/[0.1] to-transparent to-75% bg-clip-text text-center font-display text-[22vw] leading-none font-bold tracking-[-0.06em] text-transparent select-none"
      >
        Synapse
      </p>
    </footer>
  );
}
