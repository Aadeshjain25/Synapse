import { describe, expect, it } from "vitest";

import { languageName, languageNotice, type ExploreOverview } from "./explore";

const base = {
  scan: { id: "s" },
  latest: null,
  findings: {},
  pullRequests: 0,
  decisions: 0,
  historySyncedAt: null,
  historySyncError: null,
} as unknown as ExploreOverview;

describe("languageNotice", () => {
  it("is silent for a mostly TypeScript repo", () => {
    expect(
      languageNotice({
        ...base,
        understoodShare: 0.9,
        languages: [{ language: "typescript", share: 0.9, understood: true }],
      }),
    ).toBeNull();
  });

  it("names the main unsupported language and the covered share", () => {
    const text = languageNotice({
      ...base,
      understoodShare: 0.2,
      languages: [
        { language: "python", share: 0.78, understood: false },
        { language: "typescript", share: 0.2, understood: true },
      ],
    });
    expect(text).toContain("mostly Python (78% of the code)");
    expect(text).toContain("cover only 20%");
  });

  it("formats language names", () => {
    expect(languageName("csharp")).toBe("C#");
    expect(languageName("elixir")).toBe("Elixir");
  });
});
