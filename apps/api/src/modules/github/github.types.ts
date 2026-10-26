/** Subset of GitHub REST API shapes that Synapse uses. */

export interface GithubAccount {
  id: number;
  login: string;
  /** 'User' or 'Organization' */
  type: string;
}

export interface GithubInstallationResponse {
  id: number;
  account: GithubAccount | null;
  suspended_at: string | null;
}

export interface GithubRepo {
  id: number;
  name: string;
  full_name: string;
  owner: { login: string };
  private: boolean;
  visibility?: 'public' | 'private' | 'internal';
  default_branch: string;
  description: string | null;
  html_url: string;
  archived: boolean;
  /** Size in KB (public repo pages refuse very large repositories). */
  size?: number;
  stargazers_count?: number;
  language?: string | null;
}

export interface GithubUser {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string | null;
}

export interface GithubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

/** Purposes a signed OAuth/installation `state` value can carry. */
export type GithubStatePurpose = 'login' | 'install' | 'link';

export interface GithubStatePayload {
  purpose: GithubStatePurpose;
  nonce: string;
  userId?: string;
  workspaceId?: string;
  installationId?: string;
}
