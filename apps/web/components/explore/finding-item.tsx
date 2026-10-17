"use client";

import { useState } from "react";
import { ChevronDown, Copy, Network, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  findingTitle,
  type Confidence,
  type Finding,
  type FindingType,
} from "@/lib/explore";
import { cn } from "@/lib/utils";

import { CodeReceipt } from "./code-receipt";
import { useExplore } from "./explore-context";

const ICON: Record<FindingType, typeof Trash2> = {
  DEAD_CODE: Trash2,
  DUPLICATE: Copy,
  API_CALL: Network,
};

const CONFIDENCE: Record<
  Confidence,
  { label: string; variant: "destructive" | "warning" | "outline" }
> = {
  HIGH: { label: "High", variant: "destructive" },
  MEDIUM: { label: "Medium", variant: "warning" },
  LOW: { label: "Low · check first", variant: "outline" },
};

/**
 * One cleanup finding: a short title and location, with the full
 * explanation and the exact code one click away.
 */
export function FindingItem({
  finding,
  showPath = false,
}: {
  finding: Finding;
  /** Show the file path (the repo-wide Cleanup tab does, a file's story doesn't). */
  showPath?: boolean;
}) {
  const { openFile } = useExplore();
  const [open, setOpen] = useState(false);
  const Icon = ICON[finding.type];
  const confidence = CONFIDENCE[finding.confidence];
  const fileName = finding.path?.slice(finding.path.lastIndexOf("/") + 1);
  const line = finding.line ? `L${finding.line}` : "";
  const where = showPath && fileName ? [fileName, line].join(" ") : line;

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent/40"
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="shrink-0 text-sm font-medium">
          {findingTitle(finding)}
        </span>
        {finding.symbol && (
          <span className="min-w-0 truncate font-mono text-xs text-brand">
            {finding.symbol}
          </span>
        )}
        <span
          className="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted-foreground"
          title={finding.path ?? undefined}
        >
          {where}
        </span>
        <Badge variant={confidence.variant} className="shrink-0">
          {confidence.label}
        </Badge>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            !open && "-rotate-90",
          )}
          aria-hidden
        />
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-4 pt-1 pb-4 pl-11">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {finding.message}
          </p>
          {finding.path && finding.line && (
            <CodeReceipt
              path={finding.path}
              start={finding.line}
              context={3}
              maxLines={12}
            />
          )}
          {finding.relatedPath && finding.relatedLine && (
            <CodeReceipt
              path={finding.relatedPath}
              start={finding.relatedLine}
              context={3}
              maxLines={12}
              label="the other copy"
            />
          )}
          <div className="flex flex-wrap gap-3 text-xs">
            {finding.path && (
              <button
                type="button"
                onClick={() => openFile(finding.path as string)}
                className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Open file story
              </button>
            )}
            {finding.relatedPath && finding.relatedPath !== finding.path && (
              <button
                type="button"
                onClick={() => openFile(finding.relatedPath as string)}
                className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Open the other copy
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
