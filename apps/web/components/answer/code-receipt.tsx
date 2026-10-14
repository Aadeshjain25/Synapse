import { DEMO_CODE } from "@/lib/demo";
import { cn } from "@/lib/utils";

/** A cited code excerpt with the cited lines highlighted. */
export function CodeReceipt({
  className,
  animated = false,
}: {
  className?: string;
  /** Highlight the cited lines with a sweep when an ancestor Reveal shows. */
  animated?: boolean;
}) {
  const dir = DEMO_CODE.path.slice(0, DEMO_CODE.path.lastIndexOf("/") + 1);
  const file = DEMO_CODE.path.slice(dir.length);
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border bg-background font-mono text-[12.5px]",
        className,
      )}
    >
      <div className="flex items-center gap-1 border-b px-3.5 py-2.5 text-xs text-muted-foreground">
        <span className="truncate">
          {dir}
          <span className="text-foreground">{file}</span>
        </span>
        <span className="ml-auto shrink-0 pl-3">cited · {DEMO_CODE.cited}</span>
      </div>
      <div className="overflow-x-auto py-2.5">
        {DEMO_CODE.lines.map((line) => (
          <div
            key={line.n}
            className="relative flex min-w-max pr-4 leading-[22px]"
          >
            {"hot" in line && line.hot && (
              <span
                aria-hidden
                data-static={!animated}
                className="sweep absolute inset-0 bg-brand/[0.14] shadow-[inset_2px_0_0_var(--brand)]"
              />
            )}
            <span className="relative w-11 shrink-0 pr-3.5 text-right text-zinc-600 select-none">
              {line.n}
            </span>
            <span className="relative whitespace-pre text-zinc-300">
              {line.t}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
