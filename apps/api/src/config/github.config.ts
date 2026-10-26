import { readFileSync } from 'node:fs';

export interface GithubConfig {
  /** True only when every GitHub App setting is present. Otherwise GitHub routes return 503. */
  enabled: boolean;
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  /** PEM private key of the GitHub App (from GITHUB_PRIVATE_KEY or GITHUB_PRIVATE_KEY_PATH). */
  privateKey: string;
  webhookSecret: string;
  /** Public base URL of this API — used to build OAuth redirect URLs. */
  apiUrl: string;
  /**
   * Read-only token for public repositories (GITHUB_PUBLIC_TOKEN), used by the
   * no-signup public repo pages. Empty = public scanning is off.
   */
  publicToken: string;
}

function loadPrivateKey(): string {
  // Inline key (hosting platforms): newlines are usually stored as "\n".
  if (process.env.GITHUB_PRIVATE_KEY) {
    return process.env.GITHUB_PRIVATE_KEY.replace(/\\n/g, '\n');
  }
  const path = process.env.GITHUB_PRIVATE_KEY_PATH;
  if (!path) return '';
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Error(
      `GITHUB_PRIVATE_KEY_PATH points to "${path}" but the file can't be read. ` +
        'Generate a private key in the GitHub App settings (Credentials → Key pairs) and save it there.',
    );
  }
}

export default (): { github: GithubConfig } => {
  const github = {
    appId: process.env.GITHUB_APP_ID ?? '',
    slug: process.env.GITHUB_APP_SLUG ?? '',
    clientId: process.env.GITHUB_CLIENT_ID ?? '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
    privateKey: loadPrivateKey(),
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET ?? '',
    apiUrl:
      process.env.API_URL ?? `http://localhost:${process.env.PORT ?? '4000'}`,
    publicToken: process.env.GITHUB_PUBLIC_TOKEN?.trim() ?? '',
  };
  const enabled = [
    github.appId,
    github.slug,
    github.clientId,
    github.clientSecret,
    github.privateKey,
    github.webhookSecret,
  ].every(Boolean);

  return { github: { ...github, enabled } };
};
