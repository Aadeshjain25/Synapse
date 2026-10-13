import Link from "next/link";

import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

/** Temporary home page. Part 7c replaces it with the full landing page. */
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6">
      <header className="flex items-center justify-between py-6">
        <Logo />
        <Button asChild variant="ghost" size="sm">
          <Link href="/login">Sign in</Link>
        </Button>
      </header>
      <section className="flex flex-1 flex-col justify-center gap-6 pb-24">
        <p className="font-mono text-sm text-brand">Private beta</p>
        <h1 className="max-w-3xl text-5xl font-semibold tracking-tight text-balance sm:text-6xl">
          Ask your codebase anything.{" "}
          <span className="text-muted-foreground">
            Get answers with receipts.
          </span>
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          Synapse maps your repositories and answers engineering questions with
          the exact files and lines as evidence.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/signup">Get started</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/login">Sign in</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}
