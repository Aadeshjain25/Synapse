import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage, LegalSection } from "@/components/landing/legal";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What Synapse collects, why, who processes it, and what it never does with your code.",
};

const UPDATED = "31 October 2026";

export default function PrivacyPage() {
  const mail = <a href={`mailto:${SITE.privacyEmail}`}>{SITE.privacyEmail}</a>;
  return (
    <LegalPage
      eyebrow="PRIVACY"
      title="Your code stays yours."
      updated={UPDATED}
      intro={
        <>
          This policy explains what Synapse (asksynapse.in) collects, why, and
          your choices. It applies to the website, the app, the GitHub App, the
          PR bot and the Synapse MCP server used from AI tools such as Claude,
          Claude Code and Cursor. See also our{" "}
          <Link href="/terms" className="underline underline-offset-4">
            Terms
          </Link>
          .
        </>
      }
    >
      <LegalSection title="Who we are">
        <p>
          Synapse is operated by Aadesh Jain, Bengaluru, India (&quot;we&quot;,
          &quot;us&quot;). For anything about your data, write to {mail}.
        </p>
      </LegalSection>

      <LegalSection title="What we collect">
        <ul>
          <li>
            <strong>Account details:</strong> your email, name and avatar (from
            GitHub if you sign in with it), and a hashed password if you set
            one. Passwords are never stored in plain text.
          </li>
          <li>
            <strong>Workspace details:</strong> workspace names, members, roles
            and invitations.
          </li>
          <li>
            <strong>Repository data:</strong> for repositories you connect, the
            GitHub App reads metadata, file contents and history (pull requests,
            reviews, commits, linked issues) so Synapse can build a code graph
            and link decisions to lines of code.
          </li>
          <li>
            <strong>AI tool access:</strong> when you connect an AI tool, we
            store the connection (or a hashed access token), its name and when
            it was last used. We use the requests it makes only to answer them;
            we don&apos;t keep a record of your prompts or your agent&apos;s
            conversations.
          </li>
          <li>
            <strong>Waitlist details:</strong> the email and optional details
            you submit in the early-access form, used only to contact you about
            Synapse.
          </li>
          <li>
            <strong>Public repository pages:</strong> which public repositories
            are opened on asksynapse.in/github, the questions asked there and
            👍/👎 on answers, with a random id your browser makes itself (no
            account or IP address) and the site you came from. We use this only
            to improve answers.
          </li>
          <li>
            <strong>Technical data:</strong> basic request logs (such as IP
            address, time and error details) kept by our hosting providers for
            security and debugging, and privacy-friendly page analytics without
            advertising cookies.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="How we use it">
        <ul>
          <li>
            To run Synapse: scan your code, answer questions and AI-tool
            requests, and post PR comments you&apos;ve turned on.
          </li>
          <li>To keep accounts secure and the service reliable.</li>
          <li>
            To contact you about your account, changes to Synapse and, if you
            joined the waitlist, early access.
          </li>
          <li>To take payments and keep billing records.</li>
        </ul>
        <p>
          We rely on providing the service you asked for, your consent (for the
          waitlist) and our legitimate interest in keeping Synapse secure.
        </p>
      </LegalSection>

      <LegalSection title="What we never do">
        <p>
          We <strong>never train AI models on your code</strong>, never sell or
          share it, and never use it for advertising. Synapse&apos;s code graph,
          briefs and PR comments are built without any AI provider. The one
          exception is the AI check on answers, described below. When you use
          Synapse from an AI tool, the results go to that tool at your request,
          under that tool&apos;s own terms. The GitHub App cannot push, merge or
          change settings; its only write is the optional PR comment, which you
          can turn off per repository.
        </p>
      </LegalSection>

      <LegalSection title="AI-checked answers">
        <p>
          When you ask a question in Synapse (on a repository page or in the
          app), we may send the question and short excerpts of the matching code
          to Google&apos;s Gemini API, which reads them and points to the lines
          that answer it. Nothing else from your repository is sent, and briefs
          for your AI agent (MCP) never use it.
        </p>
        <ul>
          <li>
            <strong>Paid workspaces</strong> use a paid Gemini API key, under
            which Google does not use the data to improve its models.
          </li>
          <li>
            <strong>Public repository pages</strong> (asksynapse.in/github),
            which only show code that is already public, use Google&apos;s free
            tier, under which Google may use what is sent to improve its
            products.
          </li>
          <li>
            Code from private repositories is never sent on the free tier. If AI
            checks aren&apos;t available, you get Synapse&apos;s own answer,
            labelled as not AI-checked.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Who processes data for us">
        <p>
          We use a few service providers to run Synapse, each only for its job:
        </p>
        <ul>
          <li>
            <strong>Render</strong>: runs the Synapse API.
          </li>
          <li>
            <strong>Vercel</strong>: hosts the website and app, and provides
            page analytics.
          </li>
          <li>
            <strong>Neon</strong>: hosts the database (Singapore region).
          </li>
          <li>
            <strong>GitHub</strong>: the source of the repository data you
            connect.
          </li>
          <li>
            <strong>Google (Gemini API)</strong>: checks answers to questions,
            as described above.
          </li>
          <li>
            <strong>Resend</strong>: sends emails such as sign-up codes,
            password resets and scan notifications.
          </li>
          <li>
            <strong>Razorpay</strong>: processes payments. We never see or store
            full card details.
          </li>
        </ul>
        <p>Your data may be processed outside India by these providers.</p>
      </LegalSection>

      <LegalSection title="Cookies">
        <p>
          Synapse uses httpOnly cookies to keep you signed in and to protect
          sign-in flows. There are no advertising or third-party tracking
          cookies.
        </p>
        <p>
          If you arrive through a creator&apos;s link (asksynapse.in/?ref=name),
          a first-party cookie remembers that name for up to 30 days. If you
          then sign up, we note on your account which creator referred you, so
          we can pay them their share. Nothing else about you is stored with it.
        </p>
      </LegalSection>

      <LegalSection title="Security and isolation">
        <p>
          Every workspace is isolated: members of one workspace can&apos;t see
          another&apos;s data. Access is role-based (Owner, Admin, Member),
          traffic is encrypted in transit, and tokens and passwords are stored
          hashed. No system is perfectly secure; if we learn of a breach that
          affects you, we&apos;ll tell you without undue delay.
        </p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <ul>
          <li>
            Code graphs: the latest few scans of each repository; older ones are
            deleted automatically.
          </li>
          <li>
            Removing a repository deletes its data; deleting a workspace deletes
            everything in it.
          </li>
          <li>Account data: until you delete your account or ask us to.</li>
          <li>
            Hosting logs: as long as our providers keep them, usually days to
            weeks.
          </li>
        </ul>
        <p>
          You can also uninstall the GitHub App at any time from your GitHub
          settings, and disconnect AI tools in Settings → AI agents.
        </p>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>
          You can ask to access, correct, delete or export your personal data,
          withdraw consent, or raise a concern, including under India&apos;s
          Digital Personal Data Protection Act, 2023 and similar laws where you
          live. Email {mail}; we reply within 30 days.
        </p>
      </LegalSection>

      <LegalSection title="Children">
        <p>
          Synapse is for professional use and not meant for anyone under 18.
        </p>
      </LegalSection>

      <LegalSection title="Changes">
        <p>
          If we change this policy, we&apos;ll update the date above, and for
          significant changes we&apos;ll tell account owners by email before
          they take effect.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
