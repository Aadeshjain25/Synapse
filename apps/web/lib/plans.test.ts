import { describe, expect, it } from "vitest";

import { daysLeft, formatInr, PLANS, upgradeMailto } from "./plans";

describe("plans", () => {
  it("formats rupees the Indian way", () => {
    expect(formatInr(2999)).toBe("₹2,999");
    expect(formatInr(100000)).toBe("₹1,00,000");
  });

  it("counts whole days left, never negative", () => {
    const now = new Date("2026-10-18T12:00:00Z");
    expect(daysLeft("2026-10-19T00:00:00Z", now)).toBe(1);
    expect(daysLeft("2026-11-01T12:00:00Z", now)).toBe(14);
    expect(daysLeft("2026-10-01T00:00:00Z", now)).toBe(0);
  });

  it("builds an upgrade email that names the workspace", () => {
    const href = upgradeMailto("TEAM", "ws-1");
    expect(href).toMatch(/^mailto:/);
    expect(decodeURIComponent(href)).toContain("Upgrade to Synapse Team");
    expect(decodeURIComponent(href)).toContain("workspace ws-1");
  });

  it("lists Free and Pro for individuals, Team and Growth for teams", () => {
    expect(PLANS.map((p) => p.id)).toEqual(["FREE", "PRO", "TEAM", "GROWTH"]);
    expect(PLANS.filter((p) => p.audience === "team").map((p) => p.id)).toEqual(
      ["TEAM", "GROWTH"],
    );
  });
});
