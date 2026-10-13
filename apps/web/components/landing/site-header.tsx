import Link from "next/link";

import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

const LINKS = [
  { href: "/#how", label: "How it works" },
  { href: "/#product", label: "Product" },
  { href: "/#security", label: "Security" },
  { href: "/#access", label: "Early access" },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-zinc-800/70 bg-background/70 backdrop-blur-md">
      <nav
        aria-label="Main"
        className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-6"
      >
        <Link href="/" aria-label="Synapse home">
          <Logo />
        </Link>
        <div className="hidden gap-8 text-sm text-muted-foreground md:flex">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="transition-colors hover:text-foreground"
            >
              {link.label}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm" className="h-9 px-3.5">
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild size="sm" className="h-9 px-4">
            <Link href="/#access">Get early access</Link>
          </Button>
        </div>
      </nav>
    </header>
  );
}
