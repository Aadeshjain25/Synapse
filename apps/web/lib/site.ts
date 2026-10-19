/* global process */
/** Public site settings. Change these before launch. */
export const SITE = {
  name: "Synapse",
  tagline: "No blame, just context. Every line knows why it exists.",
  description:
    "Synapse is your team's memory, for humans and AI agents. It knows why every line exists, tells your AI exactly what to touch before it codes, and catches what it broke after.",
  /** Canonical origin for metadata/OG images (set NEXT_PUBLIC_SITE_URL in production). */
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  contactEmail: "aadeshjain2004@gmail.com",
  /** Where users write for help (forwards to the founder). */
  supportEmail: "support@asksynapse.in",
};
