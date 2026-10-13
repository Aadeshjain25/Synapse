import { describe, expect, it } from "vitest";

import { safeNextPath } from "./redirect";

describe("safeNextPath", () => {
  it("keeps in-app paths", () => {
    expect(safeNextPath("/workspaces/abc?github=connected")).toBe(
      "/workspaces/abc?github=connected",
    );
  });

  it.each([
    null,
    undefined,
    "",
    "https://evil.com",
    "//evil.com",
    "/\\evil.com",
    "workspaces",
  ])("falls back for %s", (value) => {
    expect(safeNextPath(value)).toBe("/workspaces");
  });
});
