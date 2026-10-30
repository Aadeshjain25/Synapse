import { api } from "./api";

export type WorkspaceRole = "OWNER" | "ADMIN" | "MEMBER";

export interface PublicUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  /** False until a password sign-up types its emailed code. */
  emailVerified?: boolean;
}

export interface Membership {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: WorkspaceRole;
}

export interface Me extends PublicUser {
  memberships: Membership[];
}

interface AuthResponse {
  user: PublicUser;
  expiresIn: number;
}

export const authApi = {
  me: () => api.get<Me>("/auth/me"),
  login: (input: { email: string; password: string }) =>
    api.post<AuthResponse>("/auth/login", input),
  signup: (input: { email: string; password: string; name?: string }) =>
    api.post<AuthResponse>("/auth/signup", input),
  logout: () => api.post<void>("/auth/logout"),
  deleteAccount: () => api.delete<void>("/auth/me"),
  forgotPassword: (email: string) =>
    api.post<void>("/auth/forgot-password", { email }),
  resetPassword: (input: { email: string; code: string; password: string }) =>
    api.post<AuthResponse>("/auth/reset-password", input),
  verifyEmail: (code: string) => api.post<void>("/auth/verify-email", { code }),
  resendEmailCode: () => api.post<void>("/auth/verify-email/resend"),
};

/** Browser URL that starts "Sign in with GitHub" (the API redirects to GitHub). */
export const GITHUB_LOGIN_URL = "/api/v1/auth/github/login";

export const DISPOSABLE_EMAIL_MESSAGE =
  "Please use a real email address. Temporary inboxes can't be used for Synapse.";

/** Where a signed-in user goes: the code page first if their email isn't verified. */
export function afterSignIn(
  me: { emailVerified?: boolean },
  next: string,
): string {
  return me.emailVerified === false
    ? `/verify-email?next=${encodeURIComponent(next)}`
    : next;
}

export const INVITE_ONLY_MESSAGE =
  "Synapse is invite-only right now. Join the waitlist and we'll let you in, or use the email your invitation was sent to.";

/** Friendly text for ?error=… codes the API puts on redirects back to /login. */
export function loginErrorMessage(code: string | null): string | null {
  if (!code) return null;
  switch (code) {
    case "github_disabled":
      return "Sign in with GitHub isn't configured on this server yet.";
    case "access_denied":
      return "GitHub sign-in was cancelled.";
    case "invalid_state":
      return "That sign-in link expired. Please try again.";
    case "conflict":
      return "An account with this email already exists. Sign in with your password.";
    case "email_exists_unverified":
      return "An account with this email already exists. Sign in with your password — you can link GitHub afterwards.";
    case "no_verified_email":
      return "Your GitHub account has no verified email address. Verify one on GitHub and try again.";
    case "invite_only":
      return INVITE_ONLY_MESSAGE;
    default:
      return "GitHub sign-in didn't work. Please try again.";
  }
}
