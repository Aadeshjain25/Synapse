import { describe, expect, it } from "vitest";

import { forPeople, parseEditMap, parseRepoInput } from "./public-repos";

const PLAN = `# Edit map: Where would I add rate limiting to login?
acme/app at ae73aa5 · confidence: high
Open only the line ranges below (Read with offset/limit); don't search for code listed here.

## Where to change
1. apps/api/src/auth/auth.controller.ts
   - AuthController.login L74–88
   - CREDENTIAL_LIMIT L40
       callers: apps/api/src/auth/auth.controller.ts:56, apps/api/src/auth/auth.controller.ts:75
2. apps/api/src/app.module.ts

## Copy this pattern: GithubApiService.request (apps/api/src/github/github-api.service.ts L337–371)
used at apps/api/src/github/github-api.service.ts:313

## Tests
- apps/api/src/swagger-docs.spec.ts
- e2e (only if the test database is running): test/utils/app.ts, test/auth.e2e-spec.ts

Make the change, run the unit tests above once, then stop.

Synapse scan ae73aa5 of main, 15 min ago · up to date with main.`;

describe("parseRepoInput", () => {
  it.each([
    ["pallets/flask", "pallets", "flask"],
    ["https://github.com/pallets/flask", "pallets", "flask"],
    ["github.com/pallets/flask.git", "pallets", "flask"],
    ["https://github.com/pallets/flask/tree/main/src", "pallets", "flask"],
    ["git@github.com:pallets/flask.git", "pallets", "flask"],
    ["asksynapse.in/github/pallets/flask", "pallets", "flask"],
    ["  www.github.com/psf/requests?tab=readme  ", "psf", "requests"],
  ])("reads %s", (input, owner, name) => {
    expect(parseRepoInput(input)).toEqual({ owner, name });
  });

  it.each(["", "flask", "pallets/", "a b/c", "pallets/.."])(
    "rejects %j",
    (input) => expect(parseRepoInput(input)).toBeNull(),
  );
});

describe("parseEditMap", () => {
  it("reads files, symbols, callers, the pattern and tests", () => {
    const map = parseEditMap(PLAN);
    expect(map?.files).toEqual([
      {
        path: "apps/api/src/auth/auth.controller.ts",
        symbols: [
          {
            name: "AuthController.login",
            startLine: 74,
            endLine: 88,
            callers: [],
          },
          {
            name: "CREDENTIAL_LIMIT",
            startLine: 40,
            endLine: 40,
            callers: [
              { path: "apps/api/src/auth/auth.controller.ts", line: 56 },
              { path: "apps/api/src/auth/auth.controller.ts", line: 75 },
            ],
          },
        ],
      },
      { path: "apps/api/src/app.module.ts", symbols: [] },
    ]);
    expect(map?.pattern).toEqual({
      name: "GithubApiService.request",
      path: "apps/api/src/github/github-api.service.ts",
      startLine: 337,
      endLine: 371,
    });
    expect(map?.tests).toEqual([
      "apps/api/src/swagger-docs.spec.ts",
      "test/utils/app.ts",
      "test/auth.e2e-spec.ts",
    ]);
    expect(map?.freshness).toMatch(/^Synapse scan ae73aa5/);
  });

  it("returns null for answers that aren't edit maps", () => {
    expect(parseEditMap("# Map of acme/app\n- backend/ 3 files")).toBeNull();
  });
});

describe("forPeople", () => {
  it("drops the lines written for coding agents", () => {
    const text = forPeople(PLAN);
    expect(text).not.toContain("Open only");
    expect(text).not.toContain("Make the change");
    expect(text).toContain("## Tests");
    expect(text).not.toContain("confidence: high");
    expect(
      forPeople(
        "Weak match: check these files\nNo files clearly match this task.\nSynapse scan abc of main",
      ),
    ).toBe("Synapse scan abc of main");
  });
});
