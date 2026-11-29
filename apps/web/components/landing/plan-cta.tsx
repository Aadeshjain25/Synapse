"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { PlanCardId } from "@/lib/plans";

import { useSignedIn } from "./use-signed-in";

/** Pricing button: sign-up for visitors, Settings (with checkout) when signed in. */
export function PlanCta({
  plan,
  seats,
  label,
  href,
  featured,
}: {
  plan: PlanCardId;
  /** Team: the developers picked on the pricing page. */
  seats?: number;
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
    } else if (plan === "PRO") {
      target = `${settings}?upgrade=PRO`;
      text = "Get Pro";
    } else if (plan === "TEAM") {
      target = `${settings}?upgrade=TEAM${seats ? `&seats=${seats}` : ""}`;
      text = "Get Team";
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
