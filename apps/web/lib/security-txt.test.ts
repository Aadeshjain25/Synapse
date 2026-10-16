import { describe, expect, it } from "vitest";

import { buildSecurityTxt } from "./security-txt";

describe("security.txt", () => {
  const now = new Date("2026-10-16T00:00:00.000Z");
  const body = buildSecurityTxt(now);

  it("includes the required RFC 9116 fields", () => {
    expect(body).toMatch(/^Contact: mailto:.+@.+$/m);
    expect(body).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T/m);
  });

  it("expires one year from now", () => {
    expect(body).toContain("Expires: 2027-10-16T00:00:00.000Z");
  });

  it("points at its canonical URL", () => {
    expect(body).toMatch(/^Canonical: .+\/\.well-known\/security\.txt$/m);
  });
});
