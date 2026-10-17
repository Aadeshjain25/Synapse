import { describe, expect, it } from "vitest";

import { buildFileTree, type TreeNode } from "./file-tree";

const f = (path: string, findings = 0) => ({ path, loc: 10, findings });
const shape = (nodes: TreeNode[]): unknown =>
  nodes.map((n) =>
    n.kind === "file" ? n.name : { [n.name]: shape(n.children) },
  );

describe("buildFileTree", () => {
  it("nests folders, folders first, alphabetical", () => {
    const tree = buildFileTree([
      f("src/b.ts"),
      f("README.ts"),
      f("src/a/x.ts"),
      f("src/a.ts"),
    ]);
    expect(shape(tree)).toEqual([
      { src: [{ a: ["x.ts"] }, "a.ts", "b.ts"] },
      "README.ts",
    ]);
  });

  it("collapses single-child folder chains", () => {
    const tree = buildFileTree([
      f("apps/api/src/main.ts"),
      f("apps/api/src/app.ts"),
    ]);
    const [root] = tree;
    expect(root?.name).toBe("apps/api/src");
    expect(root?.path).toBe("apps/api/src");
    expect(root?.children.map((c) => c.name)).toEqual(["app.ts", "main.ts"]);
  });

  it("sums files and findings per folder", () => {
    const [src] = buildFileTree([f("src/a.ts", 2), f("src/b/c.ts", 3)]);
    expect(src).toMatchObject({ files: 2, findings: 5 });
  });

  it("filters by path text", () => {
    const tree = buildFileTree(
      [f("src/payments/webhook.ts"), f("src/auth.ts")],
      "webhook",
    );
    expect(shape(tree)).toEqual([{ "src/payments": ["webhook.ts"] }]);
  });
});
