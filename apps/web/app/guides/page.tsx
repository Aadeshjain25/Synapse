import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage, LegalSection } from "@/components/landing/legal";
import { GUIDES } from "@/lib/guides";

export const metadata: Metadata = {
  title: "Guides: Claude Code, Cursor and codebase memory",
  description:
    "Short guides on reducing Claude Code token usage, making usage limits last, and giving AI coding agents memory of your codebase.",
  alternates: { canonical: "/guides" },
};

export default function GuidesPage() {
  return (
    <LegalPage
      eyebrow="GUIDES"
      title="Guides"
      updated="27 October 2026"
      intro="Practical notes on working with AI coding agents."
    >
      <LegalSection title="All guides">
        <ul>
          {GUIDES.map((g) => (
            <li key={g.slug}>
              <Link
                href={`/guides/${g.slug}`}
                className="underline underline-offset-4"
              >
                {g.title}
              </Link>
              : {g.description}
            </li>
          ))}
        </ul>
      </LegalSection>
    </LegalPage>
  );
}
