import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsentView } from "./consent-view";

export const metadata: Metadata = {
  title: "Connect an app to Synapse",
  robots: { index: false },
};

export default function OAuthAuthorizePage() {
  return (
    <Suspense>
      <ConsentView />
    </Suspense>
  );
}
