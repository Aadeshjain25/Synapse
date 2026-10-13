"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { AppHeader } from "@/components/app/app-header";
import { FullScreenLoader } from "@/components/app/full-screen-loader";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";

/** Everything under (app) needs a session; without one we go to /login. */
export default function AppLayout({ children }: { children: ReactNode }) {
  const { data: me, isPending, isError, refetch } = useMe();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!isPending && me === null) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [isPending, me, pathname, router]);

  if (isError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <p className="text-sm text-muted-foreground">
          Can&apos;t reach the Synapse API. Is it running?
        </p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (isPending || !me) return <FullScreenLoader />;

  return (
    <div className="min-h-screen">
      <AppHeader me={me} />
      <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>
    </div>
  );
}
