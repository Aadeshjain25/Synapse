import { createHash } from 'node:crypto';

/** SHA-256 as hex. Used to store tokens (sessions, invitations, API tokens) without keeping them. */
export const sha256Hex = (value: string): string =>
  createHash('sha256').update(value).digest('hex');
