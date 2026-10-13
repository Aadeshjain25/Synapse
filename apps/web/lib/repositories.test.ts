import { describe, expect, it } from "vitest";

import { repositoriesQuery } from "./repositories";

describe("repositoriesQuery", () => {
  it("is empty without filters", () => {
    expect(repositoriesQuery({})).toBe("");
  });

  it("skips page 1 and blank search", () => {
    expect(repositoriesQuery({ page: 1, search: "   " })).toBe("");
  });

  it("encodes every filter", () => {
    expect(
      repositoriesQuery({
        page: 2,
        limit: 50,
        status: "ACTIVE",
        search: " api web ",
      }),
    ).toBe("?page=2&limit=50&status=ACTIVE&search=api+web");
  });
});
