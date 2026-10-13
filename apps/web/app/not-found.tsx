import Link from "next/link";

import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center">
      <LogoMark className="size-12 text-muted-foreground" />
      <p className="font-mono text-sm text-brand">404</p>
      <h1 className="text-3xl font-semibold tracking-tight">
        No receipts for this page.
      </h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        We looked everywhere in the graph. It doesn&apos;t exist, or it moved.
      </p>
      <Button asChild variant="outline">
        <Link href="/">Back to Synapse</Link>
      </Button>
    </main>
  );
}
