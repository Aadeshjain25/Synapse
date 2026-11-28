import { ApiError } from "@/lib/api";

/** Message for a failed 6-digit email code (sign-up verification or password reset). */
export function emailCodeError(e: unknown): string {
  if (!(e instanceof ApiError))
    return "Something went wrong. Please try again.";
  if (e.status === 429) return "Too many tries. Wait a minute and try again.";
  if (e.message === "code_expired")
    return "That code has expired or had too many wrong tries. Send a new one.";
  if (e.message === "code_invalid")
    return "That code isn't right. Check the email and try again.";
  return e.message;
}
