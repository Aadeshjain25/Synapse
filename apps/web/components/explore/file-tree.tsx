"use client";

import { useEffect, useState } from "react";
import { ChevronRight, FileCode2, Folder } from "lucide-react";

import type { TreeNode } from "@/lib/file-tree";
import { cn } from "@/lib/utils";

function Node({
  node,
  depth,
  selected,
  open,
  toggle,
  onSelect,
  onPreview,
}: {
  node: TreeNode;
  depth: number;
  selected: string | null;
  open: Set<string>;
  toggle: (path: string) => void;
  onSelect: (path: string) => void;
  onPreview?: (path: string) => void;
}) {
  const indent = { paddingLeft: `${depth * 12 + 8}px` };

  if (node.kind === "file") {
    return (
      <li>
        <button
          type="button"
          onClick={() => onSelect(node.path)}
          onMouseEnter={() => onPreview?.(node.path)}
          onFocus={() => onPreview?.(node.path)}
          aria-current={selected === node.path ? "true" : undefined}
          style={indent}
          className={cn(
            "flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left font-mono text-xs transition-colors",
            selected === node.path
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          <FileCode2 className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          {node.findings > 0 && (
            <span
              className="rounded-full bg-warning/15 px-1.5 text-[10px] font-medium text-warning"
              aria-label={`${node.findings} findings`}
            >
              {node.findings}
            </span>
          )}
        </button>
      </li>
    );
  }

  const isOpen = open.has(node.path);
  return (
    <li>
      <button
        type="button"
        onClick={() => toggle(node.path)}
        aria-expanded={isOpen}
        style={indent}
        className="flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left font-mono text-xs text-foreground/90 transition-colors hover:bg-accent/60"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            isOpen && "rotate-90",
          )}
          aria-hidden
        />
        <Folder
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
        <span className="text-[10px] text-muted-foreground">{node.files}</span>
      </button>
      {isOpen && (
        <ul>
          {node.children.map((child) => (
            <Node
              key={`${child.kind}:${child.path}`}
              node={child}
              depth={depth + 1}
              selected={selected}
              open={open}
              toggle={toggle}
              onSelect={onSelect}
              onPreview={onPreview}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Collapsible folder tree; folders on the path to the selected file start open. */
export function FileTree({
  nodes,
  selected,
  onSelect,
  onPreview,
  expandAll = false,
}: {
  nodes: TreeNode[];
  selected: string | null;
  onSelect: (path: string) => void;
  /** Hover/focus on a file: a chance to start loading it early. */
  onPreview?: (path: string) => void;
  /** Open everything (used while filtering). */
  expandAll?: boolean;
}) {
  const [open, setOpen] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    // Top-level folders open by default.
    for (const node of nodes)
      if (node.kind === "folder") initial.add(node.path);
    return initial;
  });

  // Opening a file from elsewhere (search, a link) reveals it in the tree.
  useEffect(() => {
    if (!selected) return;
    const parts = selected.split("/");
    const ancestors = parts
      .slice(0, -1)
      .map((_, i) => parts.slice(0, i + 1).join("/"));
    setOpen((prev) =>
      ancestors.every((a) => prev.has(a))
        ? prev
        : new Set([...prev, ...ancestors]),
    );
  }, [selected]);

  const allFolders = (list: TreeNode[], out = new Set<string>()) => {
    for (const n of list) {
      if (n.kind === "folder") {
        out.add(n.path);
        allFolders(n.children, out);
      }
    }
    return out;
  };
  const effective = expandAll ? allFolders(nodes) : open;

  const toggle = (path: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <ul className="flex flex-col" aria-label="Files">
      {nodes.map((node) => (
        <Node
          key={`${node.kind}:${node.path}`}
          node={node}
          depth={0}
          selected={selected}
          open={effective}
          toggle={toggle}
          onSelect={onSelect}
          onPreview={onPreview}
        />
      ))}
    </ul>
  );
}
