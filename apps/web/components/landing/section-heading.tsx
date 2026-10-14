import { Reveal } from "./reveal";

export function SectionHeading({
  eyebrow,
  title,
  accent,
  id,
}: {
  eyebrow: string;
  title: string;
  /** Last words, set in the serif italic accent. */
  accent?: string;
  id: string;
}) {
  return (
    <Reveal className="flex flex-col gap-4">
      <p className="flex items-center gap-3 font-mono text-[12.5px] tracking-[0.14em] text-brand">
        <span
          aria-hidden
          className="h-px w-8 bg-gradient-to-r from-transparent to-brand"
        />
        {eyebrow}
      </p>
      <h2
        id={id}
        className="max-w-3xl font-display text-[36px] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-[52px]"
      >
        {title}
        {accent && (
          <>
            {" "}
            <span className="accent-serif">{accent}</span>
          </>
        )}
      </h2>
    </Reveal>
  );
}
