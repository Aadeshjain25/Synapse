import { describe, expect, it, vi } from "vitest";

import { ApiError, createApiClient } from "./api";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("createApiClient", () => {
  it("returns parsed JSON and always sends cookies", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(200, { ok: true }));
    const client = createApiClient({ fetchImpl });

    await expect(client.get("/health")).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/health",
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("refreshes once on 401 and retries the original request", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(401, { message: "Unauthorized" }))
      .mockResolvedValueOnce(new Response(null, { status: 200 })) // refresh
      .mockResolvedValueOnce(json(200, { id: "u1" }));
    const client = createApiClient({ fetchImpl });

    await expect(client.get("/auth/me")).resolves.toEqual({ id: "u1" });
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      "/api/v1/auth/me",
      "/api/v1/auth/refresh",
      "/api/v1/auth/me",
    ]);
  });

  it("shares one refresh between parallel 401s", async () => {
    let refreshCalls = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        return new Response(null, { status: 200 });
      }
      return refreshCalls === 0
        ? json(401, { message: "Unauthorized" })
        : json(200, { url });
    });
    const client = createApiClient({ fetchImpl: fetchImpl as typeof fetch });

    await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
    expect(refreshCalls).toBe(1);
  });

  it("throws ApiError with the server message when refresh fails", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(401, { message: "Unauthorized" }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const client = createApiClient({ fetchImpl });

    const error = await client.get("/auth/me").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
    expect((error as ApiError).message).toBe("Unauthorized");
  });

  it("never refreshes on login failures", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(json(401, { message: "Invalid email or password." }));
    const client = createApiClient({ fetchImpl });

    await expect(
      client.post("/auth/login", { email: "a@b.co", password: "x" }),
    ).rejects.toMatchObject({
      status: 401,
      message: "Invalid email or password.",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("joins validation messages from Nest", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        json(400, {
          message: ["email must be an email", "password too short"],
        }),
      );
    const client = createApiClient({ fetchImpl });

    await expect(client.post("/auth/signup", {})).rejects.toMatchObject({
      status: 400,
      message: "email must be an email. password too short",
    });
  });
});
