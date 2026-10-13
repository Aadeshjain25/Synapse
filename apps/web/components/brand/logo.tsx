import { cn } from "@/lib/utils";

/** The Synapse mark: a "cited node" — a node held in citation brackets. */
export function LogoMark({
  className,
  title,
}: {
  className?: string;
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={cn("size-7", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path
        d="M21 12 H12 V52 H21 M43 12 H52 V52 H43"
        fill="none"
        stroke="currentColor"
        strokeWidth={5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="32" r="14" className="fill-brand/20" />
      <circle cx="32" cy="32" r="8" className="fill-brand" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight",
        className,
      )}
    >
      <LogoMark />
      Synapse
    </span>
  );
}
