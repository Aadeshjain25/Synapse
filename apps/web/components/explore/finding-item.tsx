import { Copy, Network, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { Confidence, Finding, FindingType } from "@/lib/explore";

const ICON: Record<FindingType, typeof Trash2> = {
  DEAD_CODE: Trash2,
  DUPLICATE: Copy,
  API_CALL: Network,
};

const CONFIDENCE: Record<
  Confidence,
  { label: string; variant: "destructive" | "warning" | "outline" }
> = {
  HIGH: { label: "High confidence", variant: "destructive" },
  MEDIUM: { label: "Medium", variant: "warning" },
  LOW: { label: "Low · check first", variant: "outline" },
};

export function FindingItem({
  finding,
  onOpenFile,
}: {
  finding: Finding;
  onOpenFile?: (path: string) => void;
}) {
  const Icon = ICON[finding.type];
  const confidence = CONFIDENCE[finding.confidence];
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="text-sm leading-relaxed">{finding.message}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={confidence.variant}>{confidence.label}</Badge>
          {finding.path && onOpenFile && (
            <button
              type="button"
              onClick={() => onOpenFile(finding.path as string)}
              className="font-mono text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {finding.path}
              {finding.line ? `:${finding.line}` : ""}
            </button>
          )}
          {finding.relatedPath && onOpenFile && (
            <button
              type="button"
              onClick={() => onOpenFile(finding.relatedPath as string)}
              className="font-mono text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              ↔ {finding.relatedPath}
              {finding.relatedLine ? `:${finding.relatedLine}` : ""}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
