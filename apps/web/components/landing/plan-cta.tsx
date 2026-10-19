"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { PlanId } from "@/lib/plans";

import { useSignedIn } from "./use-signed-in";

/** Pricing button: sign-up for visitors, Settings (with checkout) when signed in. */
export function PlanCta({
  plan,
  label,
  href,
  featured,
}: {
  plan: PlanId;
  label: string;
  href: string;
  featured: boolean;
}) {
  const signedIn = useSignedIn();
  let target = href;
  let text = label;
  if (signedIn) {
    const settings = `/workspaces/${encodeURIComponent(signedIn.workspaceId)}/settings`;
    if (plan === "FREE") {
      target = settings;
      text = "Open app";
    } else {
      target = `${settings}?upgrade=${plan}`;
      text = `Get ${plan === "PRO" ? "Pro" : plan === "TEAM" ? "Team" : "Growth"}`;
    }
  }
  return (
    <Button asChild variant={featured ? "default" : "outline"} className="h-10">
      {target.startsWith("mailto:") ? (
        <a href={target}>{text}</a>
      ) : (
        <Link href={target}>{text}</Link>
      )}
    </Button>
  );
}
