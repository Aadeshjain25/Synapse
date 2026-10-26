import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LegalPage, LegalSection } from "@/components/landing/legal";
import { GUIDES, guideBySlug } from "@/lib/guides";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return GUIDES.map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = guideBySlug((await params).slug);
  if (!guide) return {};
  return {
    title: guide.title,
    description: guide.description,
    alternates: { canonical: `/guides/${guide.slug}` },
    openGraph: { title: guide.title, description: guide.description },
  };
}

export default async function GuidePage({ params }: Props) {
  const guide = guideBySlug((await params).slug);
  if (!guide) notFound();
  return (
    <LegalPage
      eyebrow="GUIDE"
      title={guide.title}
      updated={guide.updated}
      intro={guide.intro}
    >
      {guide.sections.map((s) => (
        <LegalSection key={s.title} title={s.title}>
          {s.paragraphs.map((p) => (
            <p key={p.slice(0, 40)}>{p}</p>
          ))}
          {s.bullets && (
            <ul>
              {s.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
        </LegalSection>
      ))}
      <LegalSection title="Try it">
        <p>
          Synapse is free to start: connect a GitHub repository and add it to
          Claude Code, Cursor or Claude in about two minutes.{" "}
          <Link href="/signup" className="underline underline-offset-4">
            Create an account
          </Link>{" "}
          or read the{" "}
          <Link href="/docs" className="underline underline-offset-4">
            docs
          </Link>
          .
        </p>
      </LegalSection>
    </LegalPage>
  );
}
