"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";

import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import { authApi, type Me } from "@/lib/auth";

export function AppHeader({ me }: { me: Me }) {
  const router = useRouter();
  const queryClient = useQueryClient();

  async function signOut() {
    try {
      await authApi.logout();
    } finally {
      queryClient.setQueryData(ME_QUERY_KEY, null);
      router.replace("/login");
    }
  }

  const initials = (me.name ?? me.email).slice(0, 2).toUpperCase();

  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
        <Link href="/workspaces">
          <Logo className="text-base" />
        </Link>
        <div className="flex items-center gap-3">
          <div className="hidden text-right text-sm leading-tight sm:block">
            <div className="font-medium">{me.name ?? "Signed in"}</div>
            <div className="text-xs text-muted-foreground">{me.email}</div>
          </div>
          <span
            aria-hidden
            className="flex size-8 items-center justify-center rounded-full bg-secondary text-xs font-semibold"
          >
            {initials}
          </span>
          <Button variant="ghost" size="sm" onClick={signOut}>
            <LogOut aria-hidden />
            Sign out
          </Button>
        </div>
      </div>
    </header>
  );
}
