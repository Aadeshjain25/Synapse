import { describe, expect, it } from "vitest";

import { initials, relativeTime } from "./format";

const NOW = new Date("2026-10-13T12:00:00Z");

describe("relativeTime", () => {
  it("says just now for under a minute", () => {
    expect(relativeTime("2026-10-13T11:59:30Z", NOW)).toBe("just now");
  });

  it("formats past and future", () => {
    expect(relativeTime("2026-10-13T09:00:00Z", NOW)).toBe("3 hours ago");
    expect(relativeTime("2026-10-12T12:00:00Z", NOW)).toBe("yesterday");
    expect(relativeTime("2026-10-20T12:00:00Z", NOW)).toBe("next week");
    expect(relativeTime("2026-10-15T12:00:00Z", NOW)).toBe("in 2 days");
  });
});

describe("initials", () => {
  it("uses first + last word of a name", () => {
    expect(initials("Aadesh Jain")).toBe("AJ");
  });
  it("uses the email local part", () => {
    expect(initials("dev.ops@acme.com")).toBe("DO");
    expect(initials("x@acme.com")).toBe("X");
  });
});
