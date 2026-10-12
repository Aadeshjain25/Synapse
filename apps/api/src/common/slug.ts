import { randomBytes } from 'node:crypto';

/** "Aadesh Jain" → "aadesh-jain" (lower-case, ASCII, hyphen-separated, ≤ 40 chars). */
export function slugify(source: string): string {
  return (
    source
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'workspace'
  );
}

/** "Aadesh Jain" → "aadesh-jain-3f9a1c". The random suffix makes collisions practically impossible. */
export function uniqueSlug(source: string): string {
  return `${slugify(source)}-${randomBytes(3).toString('hex')}`;
}

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
