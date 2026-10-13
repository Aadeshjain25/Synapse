import { Reveal } from "./reveal";
import { WaitlistForm } from "./waitlist-form";

export function EarlyAccess() {
  return (
    <section
      id="access"
      aria-labelledby="access-h"
      className="mx-auto max-w-6xl px-6 pt-24 pb-28"
    >
      <Reveal className="relative overflow-hidden rounded-3xl border bg-[#0f0f11] px-6 py-16 sm:px-12">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(ellipse_50%_80%_at_50%_0%,rgba(139,92,246,0.14),transparent_70%)]"
        />
        <div className="relative flex flex-col items-center gap-[18px] text-center">
          <h2
            id="access-h"
            className="text-[34px] leading-[1.1] font-semibold tracking-[-0.03em] text-balance sm:text-[44px]"
          >
            Ship with context, not guesswork.
          </h2>
          <p className="max-w-[560px] text-[17px] leading-relaxed text-muted-foreground">
            We&apos;re onboarding a small group of engineering teams as design
            partners. Early teams shape the roadmap.
          </p>
          <div className="mt-3.5 flex w-full justify-center">
            <WaitlistForm />
          </div>
        </div>
      </Reveal>
    </section>
  );
}
