"use client";

import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * After a few seconds of waiting, say why. The API sleeps when idle and the
 * first request wakes it, which can take a while.
 */
export function SlowHint({
  active,
  after = 4000,
  className,
}: {
  active: boolean;
  after?: number;
  className?: string;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) {
      setSlow(false);
      return;
    }
    const t = window.setTimeout(() => setSlow(true), after);
    return () => window.clearTimeout(t);
  }, [active, after]);
  if (!slow) return null;
  return (
    <p
      role="status"
      className={cn(
        "animate-[fade-up_0.4s_ease-out] text-center text-xs text-muted-foreground",
        className,
      )}
    >
      Waking up the server… the first request after a quiet spell can take up to
      a minute.
    </p>
  );
}
