"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronsUpDown,
  BookOpen,
  FolderGit2,
  LifeBuoy,
  LogOut,
  MessageSquareText,
  Plus,
  Settings,
  Users,
} from "lucide-react";

import { CreateWorkspaceDialog } from "@/components/app/create-workspace-dialog";
import { Logo, LogoMark } from "@/components/brand/logo";
import { Avatar } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import { authApi, type Me, type Membership } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/roles";
import { SITE } from "@/lib/site";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "ask", label: "Ask", icon: MessageSquareText, soon: true },
  { href: "repositories", label: "Repositories", icon: FolderGit2 },
  { href: "members", label: "Members", icon: Users },
  { href: "settings", label: "Settings", icon: Settings },
] as const;

function WorkspaceSwitcher({ me, current }: { me: Me; current: Membership }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-lg border bg-background/60 p-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand/15 text-sm font-semibold text-brand">
            {current.workspaceName.slice(0, 1).toUpperCase()}
          </span>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-sm font-medium">
              {current.workspaceName}
            </span>
            <span className="text-xs text-muted-foreground">
              {ROLE_LABEL[current.role]}
            </span>
          </span>
          <ChevronsUpDown
            className="size-4 text-muted-foreground"
            aria-hidden
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {me.memberships.map((m) => (
            <DropdownMenuItem
              key={m.workspaceId}
              onSelect={() =>
                router.push(`/workspaces/${m.workspaceId}/repositories`)
              }
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded bg-secondary text-[10px] font-semibold">
                {m.workspaceName.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate">{m.workspaceName}</span>
              {m.workspaceId === current.workspaceId && (
                <Check className="!text-foreground" aria-label="Current" />
              )}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <Plus aria-hidden />
            New workspace
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

function UserMenu({ me }: { me: Me }) {
  const router = useRouter();
  const queryClient = useQueryClient();

  async function signOut() {
    try {
      await authApi.logout();
    } finally {
      queryClient.clear();
      queryClient.setQueryData(ME_QUERY_KEY, null);
      router.replace("/login");
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-lg p-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <Avatar name={me.name ?? me.email} src={me.avatarUrl} />
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-sm font-medium">
            {me.name ?? "Signed in"}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {me.email}
          </span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60">
        <DropdownMenuLabel className="truncate">{me.email}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/">
            <LogoMark className="size-4" />
            Synapse home
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/docs">
            <BookOpen aria-hidden />
            Setup guide
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a
            href={`mailto:${SITE.supportEmail}?subject=${encodeURIComponent("Synapse help")}`}
          >
            <LifeBuoy aria-hidden />
            Help &amp; support
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={signOut}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Sidebar contents. Rendered fixed on desktop and inside a drawer on mobile. */
export function AppSidebar({
  me,
  current,
  onNavigate,
}: {
  me: Me;
  current: Membership;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const base = `/workspaces/${current.workspaceId}`;

  return (
    <div className="flex h-full flex-col gap-6 p-3">
      <Link
        href={`${base}/repositories`}
        className="px-2 pt-2"
        onClick={onNavigate}
      >
        <Logo className="text-base" />
      </Link>

      <WorkspaceSwitcher me={me} current={current} />

      <nav aria-label="Workspace" className="flex flex-col gap-0.5">
        {NAV.map((item) => {
          const href = `${base}/${item.href}`;
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={item.href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors",
                active
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              <item.icon
                aria-hidden
                className={cn("size-4", active && "text-brand")}
              />
              {item.label}
              {"soon" in item && item.soon && (
                <span className="ml-auto rounded-full border px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                  SOON
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto flex flex-col gap-3">
        <Link
          href="/docs"
          className="rounded-lg border bg-background/60 p-3 text-xs text-muted-foreground transition-colors hover:border-foreground/20"
        >
          <p className="font-medium text-foreground">Setup guide</p>
          <p className="mt-1 leading-relaxed">
            Connect Claude, Claude Code or Cursor in two minutes.
          </p>
        </Link>
        <UserMenu me={me} />
      </div>
    </div>
  );
}
