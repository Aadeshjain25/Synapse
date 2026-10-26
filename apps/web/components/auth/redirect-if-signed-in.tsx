"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { useMe } from "@/hooks/use-me";
import { safeNextPath } from "@/lib/redirect";

/**
 * On /login and /signup: someone already signed in (or coming back with the
 * Back button after signing in) goes straight to the app instead of seeing
 * the sign-in form again.
 */
export function RedirectIfSignedIn() {
  const router = useRouter();
  const params = useSearchParams();
  const { data: me } = useMe();
  useEffect(() => {
    if (me) router.replace(safeNextPath(params.get("next")));
  }, [me, params, router]);
  return null;
}
