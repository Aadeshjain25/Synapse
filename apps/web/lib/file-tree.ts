export interface TreeFile {
  path: string;
  loc: number;
  findings: number;
}

export interface TreeNode {
  name: string;
  /** Full path (for folders: the folder path). */
  path: string;
  kind: "folder" | "file";
  children: TreeNode[];
  /** Totals for the whole subtree. */
  files: number;
  findings: number;
}

/**
 * Turns flat file paths into a folder tree. Folders come first, then files,
 * both alphabetical; single-child folder chains are collapsed
 * ("apps/api/src" instead of three levels) to keep monorepos readable.
 */
export function buildFileTree(files: TreeFile[], filter = ""): TreeNode[] {
  const needle = filter.trim().toLowerCase();
  const root: TreeNode = {
    name: "",
    path: "",
    kind: "folder",
    children: [],
    files: 0,
    findings: 0,
  };

  for (const file of files) {
    if (needle && !file.path.toLowerCase().includes(needle)) continue;
    const parts = file.path.split("/");
    let node = root;
    node.files++;
    node.findings += file.findings;
    parts.forEach((part, i) => {
      const isFile = i === parts.length - 1;
      const path = parts.slice(0, i + 1).join("/");
      let child = node.children.find(
        (c) => c.name === part && c.kind === (isFile ? "file" : "folder"),
      );
      if (!child) {
        child = {
          name: part,
          path,
          kind: isFile ? "file" : "folder",
          children: [],
          files: 0,
          findings: 0,
        };
        node.children.push(child);
      }
      child.files++;
      child.findings += file.findings;
      node = child;
    });
  }

  const finish = (node: TreeNode): TreeNode => {
    let current = node;
    let only = current.children[0];
    while (
      current.kind === "folder" &&
      current.children.length === 1 &&
      only?.kind === "folder"
    ) {
      current = {
        ...only,
        name: current.name ? `${current.name}/${only.name}` : only.name,
      };
      only = current.children[0];
    }
    current.children = current.children.map(finish).sort(byKindThenName);
    return current;
  };

  return root.children.map(finish).sort(byKindThenName);
}

/** Folders first, then files; alphabetical within each. */
function byKindThenName(a: TreeNode, b: TreeNode): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return a.name.localeCompare(b.name);
}
