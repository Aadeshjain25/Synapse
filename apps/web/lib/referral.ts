import { api } from "./api";

/**
 * Creator referral links: asksynapse.in/?ref=harshita (any page).
 * The code lives in a first-party cookie for 30 days, so it survives the
 * visitor coming back later and the GitHub sign-in round trip. The first
 * creator wins. After sign-up the app asks the API to attach it once.
 */
export const REF_COOKIE = "synapse_ref";
const MAX_AGE = 30 * 24 * 60 * 60;
const REF = /^[a-z0-9][a-z0-9_-]{1,39}$/;

export function parseRef(raw: string | null | undefined): string | null {
  const ref = (raw ?? "").trim().toLowerCase();
  return REF.test(ref) ? ref : null;
}

export function readRefCookie(cookie = document.cookie): string | null {
  const match = cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${REF_COOKIE}=`));
  return match
    ? parseRef(decodeURIComponent(match.slice(REF_COOKIE.length + 1)))
    : null;
}

/** Remember ?ref= from the address bar, unless a creator already has credit. */
export function captureRef(): void {
  try {
    const ref = parseRef(
      new URLSearchParams(window.location.search).get("ref"),
    );
    if (!ref || readRefCookie()) return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${REF_COOKIE}=${ref}; Max-Age=${MAX_AGE}; Path=/; SameSite=Lax${secure}`;
  } catch {
    // Cookies blocked: no credit, nothing breaks.
  }
}

/** Signed in with a saved code: attach it to the account (the API clears it). */
export function claimRef(): void {
  try {
    if (!readRefCookie()) return;
  } catch {
    return;
  }
  void api.post("/auth/referral").catch(() => undefined);
}
