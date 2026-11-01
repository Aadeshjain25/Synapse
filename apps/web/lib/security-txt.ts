import { SITE } from "@/lib/site";

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * RFC 9116 security.txt — tells researchers how to report a vulnerability.
 * Synapse holds read access to customers' private code, so this matters.
 */
export function buildSecurityTxt(now: Date = new Date()): string {
  const expires = new Date(now.getTime() + ONE_YEAR_MS).toISOString();
  return [
    `Contact: mailto:${SITE.securityEmail}`,
    `Expires: ${expires}`,
    "Preferred-Languages: en",
    `Canonical: ${SITE.url}/.well-known/security.txt`,
    `Policy: ${SITE.url}/privacy`,
    "",
  ].join("\n");
}
