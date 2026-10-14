/**
 * The atmosphere behind everything below the hero: slow-drifting aurora
 * glows, a dot grid that fades in and out, and film grain. Purely decorative.
 */
const GLOWS = [
  {
    top: "4%",
    side: "left-[-10%]",
    color: "rgba(139,92,246,0.20)",
    delay: "0s",
  },
  {
    top: "24%",
    side: "right-[-12%]",
    color: "rgba(34,211,238,0.12)",
    delay: "-6s",
  },
  {
    top: "46%",
    side: "left-[-8%]",
    color: "rgba(129,140,248,0.16)",
    delay: "-11s",
  },
  {
    top: "68%",
    side: "right-[-10%]",
    color: "rgba(52,211,153,0.10)",
    delay: "-3s",
  },
  {
    top: "84%",
    side: "left-[20%]",
    color: "rgba(139,92,246,0.18)",
    delay: "-9s",
  },
];

export function LandingBackdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    >
      <div className="absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.07)_1px,transparent_1px)] [mask-image:linear-gradient(to_bottom,transparent,black_12%,black_45%,transparent_60%,black_75%,transparent)] [background-size:28px_28px]" />
      {GLOWS.map((g) => (
        <div
          key={g.top}
          className={`absolute ${g.side} h-[620px] w-[760px] rounded-full blur-[110px] animate-[drift_22s_ease-in-out_infinite_alternate]`}
          style={{
            top: g.top,
            background: `radial-gradient(closest-side, ${g.color}, transparent)`,
            animationDelay: g.delay,
          }}
        />
      ))}
      <div className="grain absolute inset-0" />
    </div>
  );
}
