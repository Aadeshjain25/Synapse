/**
 * Tiny fetch wrapper for the Synapse API.
 *
 * - Calls go to the same origin (/api/v1/*); next.config.js proxies them to
 *   the NestJS API, so the httpOnly auth cookies are first-party.
 * - On a 401 it refreshes the session once (POST /auth/refresh) and retries.
 *   Parallel 401s share a single refresh request, which matters because the
 *   API rotates refresh tokens and treats reuse as theft.
 */

export const API_BASE = "/api/v1";

/** Auth endpoints that must never trigger a refresh-and-retry. */
const NO_REFRESH = [
  "/auth/login",
  "/auth/signup",
  "/auth/refresh",
  "/auth/logout",
];

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

type FetchLike = typeof fetch;

export interface ApiClientOptions {
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

/** Turn a Nest error body ({ statusCode, message, error }) into readable text. */
async function toApiError(res: Response): Promise<ApiError> {
  let message = res.statusText || `Request failed (${res.status})`;
  try {
    const body: unknown = await res.json();
    if (body && typeof body === "object" && "message" in body) {
      const raw = (body as { message: unknown }).message;
      if (Array.isArray(raw)) message = raw.join(". ");
      else if (typeof raw === "string") message = raw;
    }
  } catch {
    // Non-JSON error body: keep the status text.
  }
  return new ApiError(res.status, message);
}

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = options.baseUrl ?? API_BASE;
  const doFetch: FetchLike = (...args) =>
    (options.fetchImpl ?? globalThis.fetch)(...args);

  let refreshing: Promise<boolean> | null = null;

  /** Refresh the session; concurrent callers share one in-flight request. */
  function refreshSession(): Promise<boolean> {
    if (!refreshing) {
      refreshing = doFetch(`${baseUrl}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      })
        .then((res) => res.ok)
        .catch(() => false)
        .finally(() => {
          refreshing = null;
        });
    }
    return refreshing;
  }

  async function request<T>(
    path: string,
    init: RequestInit = {},
    canRetry = true,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const res = await doFetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      credentials: "include",
    });

    if (res.status === 401 && canRetry && !NO_REFRESH.includes(path)) {
      if (await refreshSession()) return request<T>(path, init, false);
    }

    if (!res.ok) throw await toApiError(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  return {
    get: <T>(path: string, headers?: Record<string, string>) =>
      request<T>(path, headers ? { headers } : {}),
    post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
      request<T>(path, {
        method: "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(headers ? { headers } : {}),
      }),
    patch: <T>(path: string, body?: unknown) =>
      request<T>(path, { method: "PATCH", body: JSON.stringify(body ?? {}) }),
    delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
    refreshSession,
  };
}

export const api = createApiClient();
