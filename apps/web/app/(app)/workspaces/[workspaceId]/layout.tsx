"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Menu, X } from "lucide-react";

import { AppSidebar } from "@/components/app/app-sidebar";
import { Logo, LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";

/** Workspace shell: sidebar on desktop, top bar + drawer on mobile. */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data: me } = useMe();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = usePathname();
  // The repository explorer is a full-width, full-height workspace.
  const wide = /\/repositories\/[^/]+/.test(pathname);

  if (!me) return null;
  const current = me.memberships.find((m) => m.workspaceId === workspaceId);

  if (!current) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center">
        <LogoMark className="size-12 text-muted-foreground" />
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            Workspace not found
          </h1>
          <p className="text-sm text-muted-foreground">
            It doesn&apos;t exist, or you&apos;re not a member.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/workspaces">Go to my workspace</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r bg-background/50 backdrop-blur-xl md:block">
        <AppSidebar me={me} current={current} />
      </aside>

      <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/80 px-4 backdrop-blur md:hidden">
          <Link href={`/workspaces/${current.workspaceId}/repositories`}>
            <Logo className="text-base" />
          </Link>
          <DialogPrimitive.Trigger asChild>
            <Button variant="ghost" size="icon" aria-label="Open menu">
              <Menu aria-hidden />
            </Button>
          </DialogPrimitive.Trigger>
        </header>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 md:hidden" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r bg-card outline-none md:hidden">
            <DialogPrimitive.Title className="sr-only">
              Navigation
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              Workspace navigation
            </DialogPrimitive.Description>
            <AppSidebar
              me={me}
              current={current}
              onNavigate={() => setDrawerOpen(false)}
            />
            <DialogPrimitive.Close className="absolute top-4 right-3 rounded-md p-1.5 text-muted-foreground hover:bg-accent">
              <X className="size-4" aria-hidden />
              <span className="sr-only">Close menu</span>
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <main className="md:pl-64">
        <div
          className={
            wide
              ? "mx-auto flex max-w-[1600px] flex-col gap-8 px-4 py-6 sm:px-6"
              : "mx-auto flex max-w-5xl flex-col gap-8 px-4 py-8 sm:px-8 md:py-10"
          }
        >
          {children}
        </div>
      </main>
    </div>
  );
}
