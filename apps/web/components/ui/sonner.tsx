"use client";

import { Toaster as Sonner } from "sonner";

export function Toaster() {
  return (
    <Sonner
      theme="dark"
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast:
            "!bg-card !text-card-foreground !border !border-border !shadow-xl !shadow-black/40 !rounded-lg",
          description: "!text-muted-foreground",
        },
      }}
    />
  );
}
