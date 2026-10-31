/* global process */
/** Public site settings. Change these before launch. */
export const SITE = {
  name: "Synapse",
  tagline: "No blame, just context. Every line knows why it exists.",
  description:
    "Synapse is your team's memory, for humans and AI agents. It knows why every line exists, tells your AI exactly what to touch before it codes, and catches what it broke after.",
  /** What search engines show: says what Synapse is, in the words people search for. */
  seoTitle: "Synapse — Codebase memory for Claude Code & Cursor (MCP)",
  seoDescription:
    "Synapse gives Claude Code, Cursor and Claude a memory of your codebase over MCP: the exact files, lines, callers and tests before the agent starts, so it stops re-reading your repo. Fewer tokens, lower cost. TypeScript, JavaScript and Python.",
  /** Public profiles, so search engines connect them to this site. */
  sameAs: [
    "https://www.linkedin.com/in/aadeshjain25",
    "https://github.com/Aadeshjain25",
  ],
  /** Canonical origin for metadata/OG images (set NEXT_PUBLIC_SITE_URL in production). */
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  /** General contact: sales, design partners, legal questions. */
  contactEmail: "support@asksynapse.in",
  /** Data requests under the Privacy policy. */
  privacyEmail: "privacy@asksynapse.in",
  /** Security reports (security.txt). */
  securityEmail: "security@asksynapse.in",
  /** Where users write for help (forwards to the founder). */
  supportEmail: "support@asksynapse.in",
};
