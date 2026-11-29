import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage, LegalSection } from "@/components/landing/legal";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Docs",
  description:
    "Set up Synapse with Claude, Claude Code and Cursor: connect GitHub, add the MCP server, and what each tool does.",
};

const MCP_URL = `${SITE.url}/api/v1/mcp`;
const PUBLIC_MCP_URL = `${SITE.url}/api/v1/public/mcp`;

const TOOLS: [string, string][] = [
  [
    "plan_change",
    "Plan a code change: the files and line ranges to touch, their callers, the pattern to follow, decisions not to break and the tests to run. Call it once at the start of a task.",
  ],
  [
    "read_code",
    "Read one function, or a file's outline, from the latest scan.",
  ],
  [
    "why",
    "Why a file or line is the way it is: the pull requests, reviews and commits behind it, and who knows it.",
  ],
  [
    "blast_radius",
    "What depends on a function or file: every caller and importer that could break.",
  ],
  ["find_existing", "Find existing code to reuse before writing new code."],
  ["tests_for", "The tests that cover a file or function."],
  ["repo_map", "A map of the repository: areas, entry points and key files."],
  [
    "show_pattern",
    "How this repository already does something, with an example to copy.",
  ],
  [
    "check_change",
    "Check a diff before finishing: what it touches, what it may break, and which tests to run.",
  ],
  ["list_repositories", "The repositories connected to your workspace."],
];

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-white/[0.08] bg-white/[0.03] p-4 font-mono text-[13px] leading-relaxed text-foreground">
      {children}
    </pre>
  );
}

export default function DocsPage() {
  return (
    <LegalPage
      eyebrow="DOCS"
      title="Set up Synapse"
      updated="1 November 2026"
      intro={
        <>
          Synapse is your team&apos;s memory of the codebase: a code graph plus
          the why behind each line, from pull requests, reviews and commits. It
          gives AI agents the right files and context before they code, and
          comments on pull requests. Every tool is read-only.
        </>
      }
    >
      <LegalSection title="What Synapse supports today">
        <ul>
          <li>
            <strong>Code graph (briefs, blast radius, tests to run):</strong>{" "}
            TypeScript, JavaScript and Python. More languages are coming.
          </li>
          <li>
            <strong>The why behind code and the PR bot:</strong> any language on
            GitHub, from pull requests, reviews and commits.
          </li>
          <li>
            <strong>AI tools:</strong> Claude (claude.ai, Desktop, Cowork),
            Claude Code and Cursor, over MCP.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Try it now: any public repo, no account">
        <p>
          Add Synapse to your AI tool without signing up, and ask about any
          public GitHub repository. Name the repo in your question, for example
          &ldquo;Using Synapse, how does routing work in pallets/flask?&rdquo;
        </p>
        <p>
          <strong>Claude Code:</strong>
        </p>
        <Code>{`claude mcp add --transport http synapse-public ${PUBLIC_MCP_URL}`}</Code>
        <p>
          <strong>
            Claude (Settings → Connectors → custom connector) or Cursor:
          </strong>{" "}
          use this URL, no token.
        </p>
        <Code>{PUBLIC_MCP_URL}</Code>
        <p>
          The first question about a repository nobody has opened yet starts a
          scan, usually under a minute. For private repositories, set up a
          workspace below.
        </p>
      </LegalSection>

      <LegalSection title="1. Create a workspace and connect GitHub">
        <ul>
          <li>
            <Link href="/signup">Sign up</Link>. Every new workspace gets the
            Team plan free for 14 days.
          </li>
          <li>
            In <strong>Repositories</strong>, click{" "}
            <strong>Connect GitHub</strong> and install the Synapse GitHub App
            on the repositories you choose. It reads code and history; its only
            write is one optional comment per pull request.
          </li>
          <li>
            Pick the repositories to add. Synapse scans each one (usually a few
            minutes) and reads its pull request history.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="2. Connect Claude (claude.ai, Desktop, Cowork)">
        <ul>
          <li>
            In Claude, open <strong>Settings → Connectors</strong> and add a
            custom connector (or pick Synapse from the directory once it&apos;s
            listed).
          </li>
          <li>
            Name it <strong>Synapse</strong> and use this URL:
          </li>
        </ul>
        <Code>{MCP_URL}</Code>
        <p>
          Click <strong>Connect</strong>, sign in to Synapse and click{" "}
          <strong>Allow</strong>. No token is needed. Then ask, for example:
          &ldquo;Using Synapse, why does the refresh token have a grace
          window?&rdquo;
        </p>
      </LegalSection>

      <LegalSection title="3. Connect Claude Code">
        <p>
          Create a token in <strong>Settings → AI agents</strong> (it&apos;s
          shown once), then run:
        </p>
        <Code>{`claude mcp add --transport http synapse ${MCP_URL} --header "Authorization: Bearer YOUR_TOKEN"`}</Code>
        <p>
          <strong>Optional, recommended:</strong> the Synapse hook adds the
          brief to every coding prompt automatically, so the agent starts at the
          right files. Settings → AI agents has the exact setup for your token.
        </p>
      </LegalSection>

      <LegalSection title="4. Connect Cursor">
        <p>
          Add this to <code>.cursor/mcp.json</code> in your project (token from
          Settings → AI agents):
        </p>
        <Code>
          {JSON.stringify(
            {
              mcpServers: {
                synapse: {
                  url: MCP_URL,
                  headers: { Authorization: "Bearer YOUR_TOKEN" },
                },
              },
            },
            null,
            2,
          )}
        </Code>
      </LegalSection>

      <LegalSection title="Tools">
        <p>All tools are read-only and scoped to your workspace.</p>
        <ul>
          {TOOLS.map(([name, text]) => (
            <li key={name}>
              <strong>
                <code>{name}</code>
              </strong>
              : {text}
            </li>
          ))}
        </ul>
      </LegalSection>

      <LegalSection title="PR bot">
        <p>
          On every pull request in a connected repository, Synapse posts one
          comment: risk, what the change can break, the decisions behind the
          lines being changed, and the tests to run. It updates the same comment
          on every push. Turn it off per repository in Synapse.
        </p>
      </LegalSection>

      <LegalSection title="Explore any public repository">
        <p>
          No account needed: open{" "}
          <Link href="/github">asksynapse.in/github</Link> and paste a GitHub
          link, or change <code>github.com</code> to{" "}
          <code>asksynapse.in/github</code> in any repository&apos;s address.
          Synapse maps it in a minute or two (repositories up to 150 MB), then
          you get four tabs:
        </p>
        <ul>
          <li>
            <strong>Ask:</strong> “where is X handled?” in plain words. You get
            the files and lines, checked by AI against the code when available
            and labelled when not. Questions like “give me its architecture” get
            an overview.
          </li>
          <li>
            <strong>Overview:</strong> the main areas, entry points and most
            used code.
          </li>
          <li>
            <strong>Cleanup:</strong> code nothing uses, duplicate functions and
            calls inside loops.
          </li>
          <li>
            <strong>Files:</strong> every file, with its pull requests and the
            decisions behind it.
          </li>
        </ul>
        <p>
          Public pages show code that is already public. For private
          repositories, connect GitHub in a workspace. How accurate the answers
          are: see <Link href="/benchmarks">benchmarks</Link>.
        </p>
      </LegalSection>

      <LegalSection title="Plans and limits">
        <p>
          Free, Pro and Team plans differ in developers, repositories, briefs
          per month (calls to <code>plan_change</code>) and the PR bot. Team is
          priced per developer; Free includes the PR bot on 2 public
          repositories. See <Link href="/pricing">pricing</Link>. When a
          month&apos;s briefs run out, your agent is told and carries on without
          Synapse; other tools keep working.
        </p>
      </LegalSection>

      <LegalSection title="Data and privacy">
        <p>
          Your code is never used to train AI models. Synapse doesn&apos;t log
          your prompts or your agent&apos;s conversations. Every workspace is
          isolated. Details in our <Link href="/privacy">Privacy policy</Link>{" "}
          and <Link href="/terms">Terms</Link>.
        </p>
      </LegalSection>

      <LegalSection title="Support">
        <p>
          Questions or problems: write to{" "}
          <a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a>. We
          usually reply within a day.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
