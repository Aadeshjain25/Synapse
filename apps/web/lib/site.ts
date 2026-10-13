/* global process */
/** Public site settings. Change these before launch. */
export const SITE = {
  name: "Synapse",
  tagline: "Ask your codebase anything. Get answers with receipts.",
  description:
    "Synapse maps your repositories into a living graph and answers engineering questions with the exact files and lines as evidence.",
  /** Canonical origin for metadata/OG images (set NEXT_PUBLIC_SITE_URL in production). */
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  contactEmail: "aadeshjain2004@gmail.com",
};
