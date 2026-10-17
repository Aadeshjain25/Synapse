/**
 * The landing page's atmosphere, toned down for screens people work in:
 * two slow glows, a faint dot grid at the top, and film grain. Fixed behind
 * everything, so content stays readable and nothing scrolls with it.
 */
export function AppBackdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      <div className="absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.06)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_70%_45%_at_50%_0%,black,transparent)] [background-size:28px_28px]" />
      <div className="absolute -top-40 left-[-10%] h-[560px] w-[720px] animate-[drift_26s_ease-in-out_infinite_alternate] rounded-full bg-[radial-gradient(closest-side,rgba(139,92,246,0.14),transparent)] blur-[110px]" />
      <div className="absolute right-[-12%] bottom-[-20%] h-[560px] w-[760px] animate-[drift_30s_ease-in-out_infinite_alternate] rounded-full bg-[radial-gradient(closest-side,rgba(34,211,238,0.08),transparent)] blur-[120px] [animation-delay:-9s]" />
      <div className="grain absolute inset-0" />
    </div>
  );
}
