import { Suspense } from "react";
import type { Metadata } from "next";

import { RedirectIfSignedIn } from "@/components/auth/redirect-if-signed-in";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  // useSearchParams() in the form needs a Suspense boundary for static rendering.
  return (
    <Suspense>
      <RedirectIfSignedIn />
      <LoginForm />
    </Suspense>
  );
}
