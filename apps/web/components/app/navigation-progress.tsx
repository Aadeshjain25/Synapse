"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const START_EVENT = "synapse:navigation-start";

/** Call before a programmatic navigation (router.push) to show the bar. */
export function startNavigationProgress() {
  window.dispatchEvent(new Event(START_EVENT));
}

/**
 * A thin bar at the top of the window while a page is loading, so a click
 * never feels like nothing happened. Starts on internal link clicks (and
 * startNavigationProgress), finishes when the URL changes.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const timers = useRef<number[]>([]);

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  useEffect(() => {
    const start = () => {
      clear();
      setState("loading");
      // Never spin forever: a navigation that goes nowhere still settles.
      timers.current.push(window.setTimeout(() => setState("done"), 15_000));
    };
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = (event.target as HTMLElement | null)?.closest("a");
      if (
        !anchor ||
        anchor.target === "_blank" ||
        anchor.hasAttribute("download")
      )
        return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      )
        return;
      start();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener(START_EVENT, start);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(START_EVENT, start);
      clear();
    };
  }, []);

  // The URL changed: the new page is rendering.
  useEffect(() => {
    setState((s) => (s === "loading" ? "done" : s));
  }, [pathname, search]);

  useEffect(() => {
    if (state !== "done") return;
    const t = window.setTimeout(() => setState("idle"), 400);
    return () => window.clearTimeout(t);
  }, [state]);

  if (state === "idle") return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5"
    >
      <div
        className={
          state === "loading"
            ? "h-full w-[85%] origin-left animate-[progress-grow_8s_cubic-bezier(0.1,0.7,0.2,1)_forwards] bg-gradient-to-r from-brand via-violet-400 to-cyan-400 shadow-[0_0_12px_var(--brand)]"
            : "h-full w-full bg-gradient-to-r from-brand via-violet-400 to-cyan-400 opacity-0 transition-opacity duration-300"
        }
      />
    </div>
  );
}
