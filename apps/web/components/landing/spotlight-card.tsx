"use client";

import type { PointerEvent, ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A card with a soft violet light that follows the pointer. */
export function SpotlightCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      "--spot-x",
      `${event.clientX - rect.left}px`,
    );
    event.currentTarget.style.setProperty(
      "--spot-y",
      `${event.clientY - rect.top}px`,
    );
  }

  return (
    <div onPointerMove={onPointerMove} className={cn("spotlight", className)}>
      {children}
    </div>
  );
}
