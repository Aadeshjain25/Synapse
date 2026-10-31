import { describe, expect, it } from "vitest";

import { benchTotals, BENCH_REPOS } from "./benchmarks";

describe("benchmarks", () => {
  it("matches the CI report of 31 October 2026", () => {
    expect(benchTotals()).toEqual({
      questions: 62,
      engine: 71,
      top3: 92,
      ai: 84,
    });
  });

  it("never claims the AI got right what wasn't in the data", () => {
    for (const r of BENCH_REPOS)
      for (const q of r.questions) expect(q.top3 || !q.engine).toBe(true);
  });
});
