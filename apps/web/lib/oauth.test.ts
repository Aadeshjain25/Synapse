import { describe, expect, it } from "vitest";

import { deniedRedirect, oauthRequestProblem, readOAuthRequest } from "./oauth";

const params = new URLSearchParams({
  response_type: "code",
  client_id: "mcp_abc",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: "x".repeat(43),
  code_challenge_method: "S256",
  state: "st",
});

describe("oauth consent helpers", () => {
  it("reads and validates the request", () => {
    const req = readOAuthRequest(params);
    expect(req.clientId).toBe("mcp_abc");
    expect(oauthRequestProblem(req)).toBeNull();
    expect(
      oauthRequestProblem({ ...req, codeChallengeMethod: "plain" }),
    ).toContain("PKCE");
    expect(oauthRequestProblem({ ...req, responseType: "token" })).toContain(
      "unsupported",
    );
    expect(oauthRequestProblem({ ...req, clientId: "" })).toContain("missing");
  });

  it("sends a declined request back with access_denied", () => {
    expect(deniedRedirect(readOAuthRequest(params))).toBe(
      "https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st",
    );
  });
});
