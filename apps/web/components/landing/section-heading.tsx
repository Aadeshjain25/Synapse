import { Reveal } from "./reveal";

export function SectionHeading({
  eyebrow,
  title,
  id,
}: {
  eyebrow: string;
  title: string;
  id: string;
}) {
  return (
    <Reveal className="flex flex-col gap-3.5">
      <p className="font-mono text-[13px] tracking-[0.04em] text-brand">
        {eyebrow}
      </p>
      <h2
        id={id}
        className="max-w-3xl text-[34px] leading-[1.1] font-semibold tracking-[-0.03em] text-balance sm:text-[44px]"
      >
        {title}
      </h2>
    </Reveal>
  );
}
