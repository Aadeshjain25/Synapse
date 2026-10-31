import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage, LegalSection } from "@/components/landing/legal";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms",
  description: "The terms for using Synapse.",
};

const UPDATED = "31 October 2026";

export default function TermsPage() {
  const mail = <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>;
  return (
    <LegalPage
      eyebrow="TERMS"
      title="Terms of Service"
      updated={UPDATED}
      intro={
        <>
          These terms apply to Synapse (asksynapse.in): the website, the app,
          the GitHub App, the PR bot and the Synapse MCP server. By creating an
          account or using Synapse you agree to them. Our{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            Privacy policy
          </Link>{" "}
          explains how we handle data.
        </>
      }
    >
      <LegalSection title="Who we are">
        <p>
          Synapse is operated by Aadesh Jain, Bengaluru, India (&quot;we&quot;,
          &quot;us&quot;). Contact: {mail}.
        </p>
      </LegalSection>

      <LegalSection title="Your account">
        <ul>
          <li>
            You must be at least 18 and able to agree to these terms, for
            yourself or for the organisation you use Synapse for.
          </li>
          <li>
            Keep your sign-in and access tokens safe; you&apos;re responsible
            for activity under your account. Tell us at once if you think
            it&apos;s been compromised.
          </li>
          <li>
            Workspace owners decide who joins their workspace and which
            repositories and AI tools are connected.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Your code and content">
        <p>
          <strong>
            You own your code and everything you bring to Synapse.
          </strong>{" "}
          You give us only the permission we need to run the service for you: to
          read, process and store it so Synapse can scan it, answer your
          questions and AI-tool requests, and post the PR comments you&apos;ve
          turned on. We never train AI models on your code. You confirm you have
          the right to connect the repositories you connect.
        </p>
      </LegalSection>

      <LegalSection title="Acceptable use">
        <p>Don&apos;t:</p>
        <ul>
          <li>
            break the law or anyone&apos;s rights, including by connecting code
            you&apos;re not allowed to share with us;
          </li>
          <li>
            try to access other workspaces, bypass limits, or probe or attack
            the service (report security issues to {mail} instead);
          </li>
          <li>
            overload the service, scrape it, or resell it without our written
            permission;
          </li>
          <li>use Synapse to build malware or to harm others.</li>
        </ul>
        <p>
          We may suspend accounts that break these rules, and we&apos;ll tell
          you why unless the law or safety prevents it.
        </p>
      </LegalSection>

      <LegalSection title="Plans, trials and payment">
        <ul>
          <li>
            Synapse offers a free plan and paid plans; current plans, prices and
            limits are shown in the app and on our website.
          </li>
          <li>
            Trials and design-partner access are free for the period stated;
            when they end, the workspace moves to the free plan unless you
            choose a paid plan.
          </li>
          <li>
            Paid plans are paid in advance through our payment provider. Each
            payment covers 30 days; there are no automatic charges. To keep a
            plan, pay again before it ends, and payments made early add to the
            time you have left. If you don&apos;t renew, the workspace moves to
            the free plan and keeps its data.
          </li>
          <li>
            Moving to a higher plan applies at once, and the days left on your
            old plan are added to the new one at the two plans&apos; prices.
            Moving to a lower plan applies when the current paid period ends,
            so you keep what you paid for.
          </li>
          <li>
            Fees are non-refundable except where the law requires otherwise, or
            where we decide to refund in a particular case. Prices are in Indian
            rupees and are the full amount you pay; no tax is added at checkout.
          </li>
          <li>
            We&apos;ll give at least 30 days&apos; notice before a price change
            affects your plan.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="AI tools and third-party services">
        <p>
          Synapse works with tools we don&apos;t control, such as GitHub,
          Claude, Claude Code and Cursor. Their own terms apply to your use of
          them. Results Synapse sends to an AI tool are sent at your request;
          how that tool uses them is governed by its terms.
        </p>
      </LegalSection>

      <LegalSection title="Service and changes">
        <p>
          Synapse is under active development. We may add, change or remove
          features, and we&apos;ll give reasonable notice before removing
          something you rely on in a paid plan. We aim for high availability but
          don&apos;t promise the service will be uninterrupted or error-free.
        </p>
      </LegalSection>

      <LegalSection title="No warranty">
        <p>
          Synapse helps you understand and change code, but its answers, maps
          and PR comments can be incomplete or wrong. Review changes before you
          ship them. To the extent the law allows, Synapse is provided &quot;as
          is&quot; without warranties of any kind.
        </p>
      </LegalSection>

      <LegalSection title="Limitation of liability">
        <p>
          To the extent the law allows, we&apos;re not liable for indirect,
          incidental or consequential losses, or for lost profits, revenue or
          data, and our total liability for any claim is limited to the amount
          you paid us in the 12 months before the claim (or ₹5,000 if you
          haven&apos;t paid us). Nothing here limits liability that can&apos;t
          be limited by law.
        </p>
      </LegalSection>

      <LegalSection title="Ending your use">
        <p>
          You can stop using Synapse and delete your workspace at any time. We
          may end or suspend access for serious or repeated breaches of these
          terms. When an account or workspace is deleted, we delete its data as
          described in the Privacy policy.
        </p>
      </LegalSection>

      <LegalSection title="Law and disputes">
        <p>
          These terms are governed by the laws of India. Courts in Bengaluru,
          Karnataka have jurisdiction, but we&apos;ll always try to resolve a
          problem with you directly first: write to {mail}.
        </p>
      </LegalSection>

      <LegalSection title="Changes to these terms">
        <p>
          If we change these terms, we&apos;ll update the date above and, for
          significant changes, email account owners at least 14 days before they
          take effect. Continuing to use Synapse after that means you accept the
          new terms.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
