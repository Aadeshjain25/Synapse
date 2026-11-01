import { ApiError } from "./api";

/** A message that's safe to show in a toast for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // Our own busy messages say what to do; the generic limit doesn't.
    if (error.status === 429)
      return /throttl|too many requests/i.test(error.message)
        ? "Lots of questions from you in a short time. Wait a minute and try again."
        : error.message;
    if (error.status >= 500) return "The server had a problem. Try again.";
    return error.message;
  }
  return "Something went wrong. Please try again.";
}
