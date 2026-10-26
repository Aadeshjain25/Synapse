"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { useSignedIn } from "./use-signed-in";

const LINKS = [
  { id: "how", label: "How it works" },
  { id: "product", label: "Product" },
  { id: "security", label: "Security" },
  { id: "access", label: "Early access" },
];
/** Separate pages, shown after the section links. */
const PAGES = [
  { href: "/github", label: "Explore a repo" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
];

/**
 * Which landing section is under the middle of the viewport. Sections that
 * aren't on the page (e.g. on /privacy) are simply never active.
 */
function useActiveSection() {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const sections = LINKS.map((l) => document.getElementById(l.id)).filter(
      (el): el is HTMLElement => !!el,
    );
    if (!sections.length) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(entry.target.id);
        }
      },
      // A thin band across the middle of the screen decides what's "current".
      { rootMargin: "-45% 0px -50% 0px" },
    );
    sections.forEach((s) => io.observe(s));

    // Back at the hero → nothing highlighted.
    const onScroll = () => {
      const first = sections[0];
      if (first && first.getBoundingClientRect().top > window.innerHeight / 2) {
        setActive(null);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return active;
}

/** Whether the page has scrolled, and how far through it we are (0–1). */
function useScroll() {
  const [state, setState] = useState({ scrolled: false, progress: 0 });
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        setState({
          scrolled: window.scrollY > 8,
          progress: max > 0 ? Math.min(1, window.scrollY / max) : 0,
        });
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return state;
}

export function SiteHeader() {
  const active = useActiveSection();
  const { scrolled, progress } = useScroll();
  const signedIn = useSignedIn();

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b transition-colors duration-300",
        scrolled
          ? "border-zinc-800/70 bg-background/70 backdrop-blur-xl backdrop-saturate-150"
          : "border-transparent bg-transparent",
      )}
    >
      <nav
        aria-label="Main"
        className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-6"
      >
        <Link href="/" aria-label="Synapse home">
          <Logo />
        </Link>
        <div className="hidden items-center gap-1 rounded-full border border-white/[0.06] bg-white/[0.03] p-1 text-sm backdrop-blur md:flex">
          {LINKS.map((link) => {
            const isActive = active === link.id;
            return (
              <Link
                key={link.id}
                href={`/#${link.id}`}
                aria-current={isActive ? "true" : undefined}
                className={cn(
                  "relative rounded-full px-3.5 py-1.5 transition-colors duration-300",
                  isActive
                    ? "bg-white/[0.08] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {link.label}
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-x-3 -bottom-[5px] h-px bg-gradient-to-r from-transparent via-brand to-transparent transition-opacity duration-300",
                    isActive ? "opacity-100" : "opacity-0",
                  )}
                />
              </Link>
            );
          })}
          {PAGES.map((page) => (
            <Link
              key={page.href}
              href={page.href}
              className="relative rounded-full px-3.5 py-1.5 text-muted-foreground transition-colors duration-300 hover:text-foreground"
            >
              {page.label}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {signedIn ? (
            <Button asChild size="sm" className="h-9 px-4">
              <Link href="/workspaces">Open app</Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="ghost" size="sm" className="h-9 px-3.5">
                <Link href="/login">Sign in</Link>
              </Button>
              <Button asChild size="sm" className="h-9 px-4">
                <Link href="/signup">Start free</Link>
              </Button>
            </>
          )}
        </div>
      </nav>
      <div
        aria-hidden
        className="absolute bottom-[-1px] left-0 h-px origin-left bg-gradient-to-r from-brand via-cyan-400 to-brand"
        style={{ width: "100%", transform: `scaleX(${progress})` }}
      />
    </header>
  );
}
