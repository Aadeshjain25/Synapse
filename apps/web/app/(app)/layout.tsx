"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { AppBackdrop } from "@/components/app/app-backdrop";
import { FullScreenLoader } from "@/components/app/full-screen-loader";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";
import { claimRef } from "@/lib/referral";

/** Everything under (app) needs a session; without one we go to /login. */
export default function AppLayout({ children }: { children: ReactNode }) {
  const { data: me, isPending, isError, refetch } = useMe();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!isPending && me === null) {
      // Keep the query string too, e.g. /invite?token=… must survive sign-in.
      const next = `${pathname}${window.location.search}`;
      router.replace(`/login?next=${encodeURIComponent(next)}`);
    } else if (me && me.emailVerified === false) {
      // A new password account confirms its email before using the app.
      const next = `${pathname}${window.location.search}`;
      router.replace(`/verify-email?next=${encodeURIComponent(next)}`);
    }
  }, [isPending, me, pathname, router]);

  // A new account that came through a creator link gets credited once.
  const ready = Boolean(me && me.emailVerified !== false);
  useEffect(() => {
    if (ready) claimRef();
  }, [ready]);

  if (isError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
        <LogoMark className="size-10 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          Can&apos;t reach the Synapse API. Is it running?
        </p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (isPending || !me || me.emailVerified === false)
    return <FullScreenLoader />;

  return (
    <>
      <AppBackdrop />
      {children}
    </>
  );
}
