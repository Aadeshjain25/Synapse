import { Sparkles } from "lucide-react";

import type { Citation } from "@/lib/demo";
import { cn } from "@/lib/utils";

/** The numbered "receipt" chip: [n] dir/file  Lx–y */
export function CitationChip({ cite }: { cite: Citation }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-lg border border-white/[0.06] bg-background/70 px-2.5 py-2 font-mono text-xs">
      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-brand text-[10.5px] font-medium text-brand-foreground">
        {cite.n}
      </span>
      <span className="min-w-0 truncate text-muted-foreground">
        {cite.dir}
        <span className="text-foreground">{cite.file}</span>
      </span>
      <span className="ml-auto shrink-0 text-muted-foreground">
        {cite.lines}
      </span>
    </div>
  );
}

export function AnswerCard({
  answer,
  meta,
  cites,
  className,
}: {
  answer: string;
  meta?: string;
  cites: Citation[];
  className?: string;
}) {
  return (
    <article
      aria-label="Example answer"
      className={cn(
        "overflow-hidden rounded-2xl border bg-card/95 shadow-2xl shadow-black/60 backdrop-blur",
        className,
      )}
    >
      <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-4 py-3">
        <Sparkles className="size-4 text-brand" aria-hidden />
        <span className="text-[13px] font-semibold">Answer</span>
        {meta && (
          <span className="ml-auto font-mono text-xs text-muted-foreground">
            {meta}
          </span>
        )}
      </div>
      <p className="px-4 pt-4 pb-1.5 text-[14.5px] leading-relaxed text-foreground/90">
        {answer}
      </p>
      <div className="flex flex-col gap-1.5 px-3 pt-2.5 pb-3.5">
        {cites.map((cite) => (
          <CitationChip key={cite.n} cite={cite} />
        ))}
      </div>
    </article>
  );
}
