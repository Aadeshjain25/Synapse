import { Reveal } from "./reveal";
import { WaitlistForm } from "./waitlist-form";

export function EarlyAccess() {
  return (
    <section
      id="access"
      aria-labelledby="access-h"
      className="mx-auto max-w-6xl px-6 pt-24 pb-28"
    >
      <Reveal className="beam-border relative overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.025] px-6 py-16 backdrop-blur-sm sm:px-12">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(ellipse_50%_80%_at_50%_0%,rgba(139,92,246,0.22),transparent_70%),radial-gradient(ellipse_40%_60%_at_50%_120%,rgba(34,211,238,0.12),transparent_70%)]"
        />
        <div className="relative flex flex-col items-center gap-[18px] text-center">
          <h2
            id="access-h"
            className="font-display text-[36px] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-[56px]"
          >
            Ship with context,{" "}
            <span className="accent-serif">not guesswork.</span>
          </h2>
          <p className="max-w-[560px] text-[17px] leading-relaxed text-muted-foreground">
            Live today. We&apos;re onboarding a small group of engineering teams
            as design partners: free for three months, and you shape the
            roadmap.
          </p>
          <div className="mt-3.5 flex w-full justify-center">
            <WaitlistForm />
          </div>
        </div>
      </Reveal>
    </section>
  );
}
