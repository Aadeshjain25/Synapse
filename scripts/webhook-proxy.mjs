/**
 * Forwards GitHub webhooks to your laptop during development.
 *
 *   GitHub ──► https://smee.io/<channel> ──► this script ──► http://localhost:4000/api/v1/github/webhooks
 *
 * Usage:  pnpm webhooks:dev   (keep it running next to `pnpm dev`)
 * Needs GITHUB_WEBHOOK_PROXY_URL in the repo-root .env.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { config } from 'dotenv';
import SmeeClient from 'smee-client';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
config({ path: path.join(root, '.env'), quiet: true });

const source = process.env.GITHUB_WEBHOOK_PROXY_URL;
if (!source) {
  console.error('GITHUB_WEBHOOK_PROXY_URL is not set in .env (create one at https://smee.io/new).');
  process.exit(1);
}

const target = `http://localhost:${process.env.PORT ?? '4000'}/api/v1/github/webhooks`;
console.log(`Forwarding ${source}\n        → ${target}\n(Ctrl + C to stop)`);

new SmeeClient({ source, target, logger: console }).start();
