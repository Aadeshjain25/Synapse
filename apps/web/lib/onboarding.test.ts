import { describe, expect, it } from "vitest";

import { onboardingSteps } from "./onboarding";

describe("onboardingSteps", () => {
  it("marks steps done and links the PR bot comment", () => {
    const steps = onboardingSteps(
      {
        repositories: 2,
        scanned: 1,
        historySynced: 0,
        latestReview: {
          repository: "acme/shop",
          repositoryId: "r1",
          number: 42,
          url: "https://github.com/acme/shop/pull/42#issuecomment-1",
        },
        aiConnected: false,
      },
      "w1",
    );
    expect(steps.map((s) => [s.id, s.done])).toEqual([
      ["connect", true],
      ["scan", true],
      ["history", false],
      ["review", true],
      ["ai", false],
    ]);
    expect(steps[3]?.title).toBe("PR bot reviewed acme/shop #42");
    expect(steps[3]?.href).toContain("/pull/42");
    expect(steps[4]).toMatchObject({
      href: "/workspaces/w1/settings",
      action: "Set up",
    });
  });
});
