import type { Metadata } from "next";

import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What Synapse collects, why, and what it never does with your code.",
};

const UPDATED = "13 October 2026";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      <div className="flex flex-col gap-3 text-[15px] leading-relaxed text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground">
        {children}
      </div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex max-w-2xl flex-col gap-10 px-6 py-20">
        <div className="flex flex-col gap-3">
          <p className="font-mono text-[13px] text-brand">PRIVACY</p>
          <h1 className="text-4xl font-semibold tracking-tight">
            Your code stays yours.
          </h1>
          <p className="text-sm text-muted-foreground">
            Last updated {UPDATED}. Synapse is in private beta; this page will
            grow with the product, and we&apos;ll say here when it changes.
          </p>
        </div>

        <Section title="What we collect">
          <p>
            <strong>Account details</strong> — your email, name, and avatar
            (from GitHub if you sign in with it), plus a hashed password if you
            set one. We never store passwords in plain text.
          </p>
          <p>
            <strong>Waitlist details</strong> — the email and optional details
            you submit in the early-access form, used only to contact you about
            Synapse.
          </p>
          <p>
            <strong>Repository data</strong> — for repositories you connect, the
            GitHub App reads metadata and file contents so Synapse can map and
            answer questions about them. Its only write is a context comment on
            pull requests, which you can turn off per repository.
          </p>
        </Section>

        <Section title="What we never do">
          <p>
            We <strong>never train models on your code</strong>, never send it
            through free-tier AI services, and never sell or share it. The
            GitHub App cannot push, merge, or change settings.
          </p>
        </Section>

        <Section title="Cookies">
          <p>
            Synapse uses two httpOnly cookies to keep you signed in. There are
            no advertising or third-party tracking cookies.
          </p>
        </Section>

        <Section title="Isolation and deletion">
          <p>
            Every workspace is isolated: members of one workspace can&apos;t see
            another&apos;s data. Removing a repository deletes its data from
            Synapse; deleting a workspace deletes everything in it. You can
            uninstall the GitHub App at any time from your GitHub settings.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Questions or deletion requests:{" "}
            <a
              href={`mailto:${SITE.contactEmail}`}
              className="text-foreground underline underline-offset-4"
            >
              {SITE.contactEmail}
            </a>
            .
          </p>
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
