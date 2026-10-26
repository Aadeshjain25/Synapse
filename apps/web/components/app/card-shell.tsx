import Link from "next/link";
import type { ReactNode } from "react";

import { Logo } from "@/components/brand/logo";
import { Card } from "@/components/ui/card";

/** A centred card under the logo: invite and sign-in consent screens. */
export function CardShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 px-6 py-12">
      <Link href="/">
        <Logo />
      </Link>
      <Card className="w-full max-w-md gap-5 p-8">{children}</Card>
    </div>
  );
}
