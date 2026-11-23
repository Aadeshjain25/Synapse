import { describe, expect, it } from "vitest";

import { parseRef, readRefCookie } from "./referral";

describe("referral codes", () => {
  it("keeps clean codes, lower-cased", () => {
    expect(parseRef("Harshita")).toBe("harshita");
    expect(parseRef("dev_guy-23")).toBe("dev_guy-23");
  });

  it("drops junk", () => {
    expect(parseRef("a")).toBeNull();
    expect(parseRef("<b>")).toBeNull();
    expect(parseRef("has space")).toBeNull();
    expect(parseRef(null)).toBeNull();
  });

  it("reads the code from the cookie string", () => {
    expect(readRefCookie("a=1; synapse_ref=harshita; b=2")).toBe("harshita");
    expect(readRefCookie("a=1")).toBeNull();
    expect(readRefCookie("synapse_ref=%3Cbad%3E")).toBeNull();
  });
});
