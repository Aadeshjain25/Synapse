import { Suspense } from "react";
import type { Metadata } from "next";

import { LandingBackdrop } from "@/components/landing/backdrop";
import { SiteHeader } from "@/components/landing/site-header";
import { PublicRepoView } from "@/components/public/public-repo-view";

type Params = Promise<{ owner: string; name: string }>;

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { owner, name } = await params;
  const full = `${decodeURIComponent(owner)}/${decodeURIComponent(name)}`;
  return {
    title: `${full}: code map & architecture`,
    description: `Explore ${full}: its main areas, where any change goes, callers, tests and dead code. Free, no signup.`,
    alternates: { canonical: `/github/${owner}/${name}` },
  };
}

export default async function PublicRepoPage({ params }: { params: Params }) {
  const { owner, name } = await params;
  return (
    <>
      <SiteHeader />
      <main className="relative isolate min-h-dvh">
        <LandingBackdrop />
        <Suspense>
          <PublicRepoView
            owner={decodeURIComponent(owner)}
            name={decodeURIComponent(name)}
          />
        </Suspense>
      </main>
    </>
  );
}
