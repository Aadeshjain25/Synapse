"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { NavigationProgress } from "@/components/app/navigation-progress";
import { Toaster } from "@/components/ui/sonner";
import { captureRef } from "@/lib/referral";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  );
  // Creator links (?ref=…) work on every page.
  useEffect(() => captureRef(), []);
  return (
    <QueryClientProvider client={queryClient}>
      <Suspense>
        <NavigationProgress />
      </Suspense>
      {children}
      <Toaster />
    </QueryClientProvider>
  );
}
