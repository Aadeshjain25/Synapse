import { Sparkles } from "lucide-react";

import type { Citation } from "@/lib/demo";
import { cn } from "@/lib/utils";

/** The numbered "receipt" chip: [n] dir/file  Lx–y */
export function CitationChip({
  cite,
  glass = false,
  className,
  style,
}: {
  cite: Citation;
  glass?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={style}
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 font-mono text-xs",
        glass
          ? "border-white/[0.08] bg-white/[0.035]"
          : "border-white/[0.06] bg-background/70",
        className,
      )}
    >
      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-brand text-[10.5px] font-medium text-brand-foreground shadow-[0_0_12px_rgba(139,92,246,0.6)]">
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
  glass = false,
  className,
}: {
  answer: string;
  meta?: string;
  cites: Citation[];
  /** Frosted, translucent version for use over the 3D hero. */
  glass?: boolean;
  className?: string;
}) {
  return (
    <article
      aria-label="Example answer"
      className={cn(
        "relative overflow-hidden rounded-2xl border",
        glass
          ? "border-white/10 bg-white/[0.045] shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_40px_100px_-30px_rgba(0,0,0,0.95)] backdrop-blur-2xl backdrop-saturate-150"
          : "bg-card/95 shadow-2xl shadow-black/60 backdrop-blur",
        className,
      )}
    >
      {glass && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.08),transparent_40%),radial-gradient(ellipse_at_top_right,rgba(139,92,246,0.18),transparent_60%)]"
        />
      )}
      <div
        className={cn(
          "relative flex items-center gap-2.5 border-b px-4 py-3",
          glass ? "border-white/[0.08]" : "border-white/[0.06]",
        )}
      >
        <Sparkles className="size-4 text-brand" aria-hidden />
        <span className="text-[13px] font-semibold">Answer</span>
        {meta && (
          <span className="ml-auto font-mono text-xs text-muted-foreground">
            {meta}
          </span>
        )}
      </div>
      <p className="relative px-4 pt-4 pb-1.5 text-[14.5px] leading-relaxed text-foreground/90">
        {answer}
      </p>
      <div className="relative flex flex-col gap-1.5 px-3 pt-2.5 pb-3.5">
        {cites.map((cite, i) => (
          <CitationChip
            key={cite.n}
            cite={cite}
            glass={glass}
            className={
              glass
                ? "animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both]"
                : undefined
            }
            style={glass ? { animationDelay: `${250 + i * 120}ms` } : undefined}
          />
        ))}
      </div>
    </article>
  );
}
