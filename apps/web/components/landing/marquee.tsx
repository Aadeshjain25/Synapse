import { Sparkles } from "lucide-react";

const ROW_A = [
  "Why is this retry guarded by a lock?",
  "Who knows the payments module best?",
  "What breaks if I rename this column?",
  "Which services call the billing API?",
  "Where is rate limiting configured?",
  "Why does checkout retry twice?",
];
const ROW_B = [
  "What does this webhook do on uninstall?",
  "Does this function already exist?",
  "Where do we validate invitation tokens?",
  "Who owns the payments module?",
  "Which code has zero callers?",
  "How is a workspace kept isolated?",
];

function Row({ items, reverse }: { items: string[]; reverse?: boolean }) {
  // Two copies side by side; the track moves by half its width and loops.
  const track = [...items, ...items];
  return (
    <div className="flex overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]">
      <div
        className="flex w-max shrink-0 gap-3 pr-3 hover:[animation-play-state:paused]"
        style={{
          animation: `marquee ${reverse ? 46 : 40}s linear infinite${reverse ? " reverse" : ""}`,
        }}
      >
        {track.map((q, i) => (
          <span
            key={`${q}-${i}`}
            className="inline-flex items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.03] px-4 py-2 text-sm whitespace-nowrap text-zinc-300 backdrop-blur-sm"
          >
            <Sparkles className="size-3.5 text-brand" aria-hidden />
            {q}
          </span>
        ))}
      </div>
    </div>
  );
}

/** "Questions teams ask" — two rows drifting in opposite directions. */
export function QuestionMarquee() {
  return (
    <section aria-label="Example questions" className="relative py-14">
      <p className="mb-6 text-center font-mono text-[12px] tracking-[0.14em] text-zinc-500">
        QUESTIONS TEAMS ASK SYNAPSE
      </p>
      <div className="flex flex-col gap-3">
        <Row items={ROW_A} />
        <Row items={ROW_B} reverse />
      </div>
    </section>
  );
}
