import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { DEMO_CODE } from "./demo";

/**
 * The landing page promises "answers with receipts", so its example citations
 * must point at real lines. This fails when the cited API code moves.
 */
const repoRoot = resolve(__dirname, "../../..");
const line = (path: string, n: number) =>
  readFileSync(resolve(repoRoot, path), "utf8").split("\n")[n - 1] ?? "";

describe("demo citations", () => {
  it.each([
    ["apps/api/src/modules/auth/auth.service.ts", 114, "async refresh("],
    [
      "apps/api/src/modules/auth/auth.service.ts",
      128,
      "if (session.revokedAt)",
    ],
    [
      "apps/api/src/modules/auth/auth.service.ts",
      134,
      "this.revokeFamily(session.familyId",
    ],
    [
      "apps/api/src/modules/auth/auth.service.ts",
      139,
      "Refresh token has been revoked.",
    ],
    ["apps/api/src/modules/auth/token.service.ts", 57, "hashToken("],
    [
      "apps/api/src/modules/github/github-workspace.controller.ts",
      108,
      "@Post('repositories')",
    ],
    [
      "apps/api/src/modules/github/github-workspace.controller.ts",
      109,
      "@RequireRole(WorkspaceRole.ADMIN)",
    ],
    ["apps/api/src/modules/workspaces/workspace-roles.ts", 16, "| Action"],
    [
      "apps/api/src/modules/github/github-webhooks.service.ts",
      149,
      "installation_repositories",
    ],
    [
      "apps/api/src/modules/github/github-webhooks.service.ts",
      222,
      "$transaction",
    ],
  ])("%s L%i contains %s", (path, n, text) => {
    expect(line(path, n)).toContain(text);
  });

  it("the code receipt matches auth.service.ts", () => {
    for (const { n, t } of DEMO_CODE.lines) {
      if (t.includes("…") || !t.trim()) continue;
      expect(line(DEMO_CODE.path, n).trim()).toBe(t.trim());
    }
  });
});
