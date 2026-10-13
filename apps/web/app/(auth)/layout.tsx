import Link from "next/link";
import type { ReactNode } from "react";

import { Logo } from "@/components/brand/logo";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-10">
        <Link href="/" className="w-fit">
          <Logo />
        </Link>
        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          {children}
        </main>
        <p className="text-xs text-muted-foreground">
          Read-only GitHub access · Your code is never used for training
        </p>
      </div>
      <aside className="relative hidden overflow-hidden border-l bg-card lg:flex lg:flex-col lg:justify-end lg:p-12">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(ellipse_at_30%_20%,rgba(139,92,246,0.18),transparent_60%),radial-gradient(ellipse_at_80%_70%,rgba(34,211,238,0.08),transparent_60%)]"
        />
        <div className="relative max-w-md rounded-xl border bg-background/80 p-6 backdrop-blur">
          <p className="font-mono text-xs text-muted-foreground">
            ask › where are refresh tokens rotated?
          </p>
          <p className="mt-3 text-[15px] leading-relaxed">
            In{" "}
            <code className="font-mono text-sm text-brand">
              AuthService.refresh()
            </code>
            . Each refresh issues a new token and revokes the old one; a reused
            token revokes the whole session family.
          </p>
          <div className="mt-4 flex items-center gap-2 rounded-md border bg-card px-3 py-2 font-mono text-xs">
            <span className="flex size-4 items-center justify-center rounded bg-brand text-[10px] text-brand-foreground">
              1
            </span>
            <span className="text-muted-foreground">auth/</span>
            <span>auth.service.ts</span>
            <span className="ml-auto text-muted-foreground">L120–131</span>
          </div>
        </div>
      </aside>
    </div>
  );
}
