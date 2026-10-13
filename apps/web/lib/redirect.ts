/**
 * Only allow redirects to paths inside this app ("/workspaces/…"), never to
 * another site ("//evil.com", "https://…"), so ?next= can't be abused.
 */
export function safeNextPath(
  next: string | null | undefined,
  fallback = "/workspaces",
): string {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.startsWith("/\\")
  ) {
    return fallback;
  }
  return next;
}
