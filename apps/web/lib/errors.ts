import { ApiError } from "./api";

/** A message that's safe to show in a toast for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return "Too many requests. Wait a minute.";
    if (error.status >= 500) return "The server had a problem. Try again.";
    return error.message;
  }
  return "Something went wrong. Please try again.";
}
