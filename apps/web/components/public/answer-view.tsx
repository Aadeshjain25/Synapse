"use client";

import { Fragment, useState, type ReactNode } from "react";
import {
  CircleHelp,
  FileCode2,
  FlaskConical,
  Info,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";

import { CodeReceipt } from "@/components/explore/code-receipt";
import { useExplore } from "@/components/explore/explore-context";
import { Badge } from "@/components/ui/badge";
import { publicApi, type AskAnswer, type EditMap } from "@/lib/public-repos";
import { cn } from "@/lib/utils";

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const dirName = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

function PathButton({ path, line }: { path: string; line?: number }) {
  const { openFile } = useExplore();
  return (
    <button
      type="button"
      onClick={() => openFile(path, line)}
      className="min-w-0 truncate text-left font-mono text-xs hover:underline"
      title={path}
    >
      <span className="text-muted-foreground">{dirName(path)}</span>
      <span className="text-foreground">{fileName(path)}</span>
      {line !== undefined && (
        <span className="text-muted-foreground">:{line}</span>
      )}
    </button>
  );
}

/** plan_change's edit map as cards: where to change, the pattern, the tests. */
export function EditMapView({
  map,
  lead = "Start here",
}: {
  map: EditMap;
  /** Badge on the first file; null when the engine isn't sure. */
  lead?: string | null;
}) {
  const first = map.files[0]?.symbols.find((s) => s.startLine !== null);
  return (
    <div className="flex flex-col gap-3">
      {map.files.map((file, i) => (
        <div
          key={file.path}
          style={{ animationDelay: `${i * 70}ms` }}
          className={cn(
            "flex animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-3 rounded-xl border bg-card p-4 transition-colors duration-300 hover:border-white/[0.14]",
            i === 0 &&
              !!lead &&
              "border-brand/40 bg-brand/[0.04] shadow-[0_0_50px_-24px_rgba(139,92,246,0.6)] hover:border-brand/60",
          )}
        >
          <div className="flex items-center gap-2">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-semibold">
              {i + 1}
            </span>
            <FileCode2
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            <PathButton path={file.path} />
            {i === 0 && lead && (
              <Badge variant="brand" className="ml-auto shrink-0">
                {lead}
              </Badge>
            )}
          </div>
          {file.symbols.length > 0 && (
            <ul className="flex flex-col gap-2 pl-7">
              {file.symbols.map((symbol) => (
                <li key={symbol.name} className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-mono font-medium">{symbol.name}</span>
                    {symbol.startLine !== null && (
                      <span className="font-mono text-xs text-muted-foreground">
                        L{symbol.startLine}
                        {symbol.endLine !== symbol.startLine &&
                          `–${symbol.endLine}`}
                      </span>
                    )}
                  </div>
                  {symbol.callers.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-muted-foreground">
                        called from
                      </span>
                      {symbol.callers.slice(0, 6).map((c) => (
                        <span
                          key={`${c.path}:${c.line}`}
                          className="rounded-md border bg-background px-1.5 py-0.5"
                        >
                          <PathButton path={c.path} line={c.line} />
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {i === 0 && first?.startLine && (
            <CodeReceipt
              path={file.path}
              start={first.startLine}
              end={first.endLine ?? first.startLine}
              maxLines={14}
            />
          )}
        </div>
      ))}

      {map.pattern && (
        <div className="flex animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-2 rounded-xl border bg-card p-4 [animation-delay:250ms]">
          <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            <Sparkles aria-hidden className="size-3.5" />
            Pattern to copy
          </p>
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-mono font-medium">{map.pattern.name}</span>
            <PathButton path={map.pattern.path} line={map.pattern.startLine} />
          </div>
        </div>
      )}

      {map.tests.length > 0 && (
        <div className="flex animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-2 rounded-xl border bg-card p-4 [animation-delay:250ms]">
          <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            <FlaskConical aria-hidden className="size-3.5" />
            Tests that cover it
          </p>
          <div className="flex flex-col gap-1">
            {map.tests.map((t) => (
              <PathButton key={t} path={t} />
            ))}
          </div>
        </div>
      )}

      {map.freshness && (
        <p className="text-xs text-muted-foreground">{map.freshness}</p>
      )}
    </div>
  );
}

/** `code` spans and **bold** inside a line. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 1)
      return (
        <code
          key={i}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]"
        >
          {part.slice(1, -1)}
        </code>
      );
    if (part.startsWith("**") && part.endsWith("**") && part.length > 3)
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** The engine's markdown, readable: headings, lists and code words. */
export function MarkdownText({ markdown }: { markdown: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    const items = list;
    list = [];
    blocks.push(
      <ul key={blocks.length} className="flex flex-col gap-1 pl-4">
        {items.map((item, i) => (
          <li
            key={i}
            className="list-disc text-sm leading-relaxed marker:text-muted-foreground"
          >
            {inline(item)}
          </li>
        ))}
      </ul>,
    );
  };

  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (/^([-*]|\d+\.)\s+/.test(line)) {
      list.push(line.replace(/^([-*]|\d+\.)\s+/, ""));
      continue;
    }
    flush();
    if (!line) continue;
    if (line.startsWith("# "))
      blocks.push(
        <h3 key={blocks.length} className="text-base font-semibold">
          {inline(line.slice(2))}
        </h3>,
      );
    else if (line.startsWith("## "))
      blocks.push(
        <h4 key={blocks.length} className="pt-2 text-sm font-semibold">
          {inline(line.slice(3))}
        </h4>,
      );
    else
      blocks.push(
        <p
          key={blocks.length}
          className="text-sm leading-relaxed text-muted-foreground"
        >
          {inline(line)}
        </p>,
      );
  }
  flush();
  return <div className="flex flex-col gap-2">{blocks}</div>;
}

/** Picks an AI model made after reading the code, each with its lines. */
export function CheckedAnswerView({ ai }: { ai: AskAnswer["ai"] }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-2 rounded-xl border border-success/30 bg-success/[0.05] p-4">
        <p className="flex items-center gap-2 text-xs font-medium text-success">
          <ShieldCheck aria-hidden className="size-4" />
          Checked by AI against the code
        </p>
        {ai.summary && <p className="text-sm leading-relaxed">{ai.summary}</p>}
      </div>
      {ai.picks.map((pick, i) => (
        <div
          key={`${pick.path}:${pick.startLine}`}
          style={{ animationDelay: `${(i + 1) * 80}ms` }}
          className={cn(
            "flex animate-[fade-up_.5s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-3 rounded-xl border bg-card p-4",
            i === 0 &&
              "border-brand/40 bg-brand/[0.04] shadow-[0_0_50px_-24px_rgba(139,92,246,0.6)]",
          )}
        >
          <div className="flex items-center gap-2">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-semibold">
              {i + 1}
            </span>
            <FileCode2
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            <PathButton path={pick.path} line={pick.startLine} />
            {i === 0 && (
              <Badge variant="brand" className="ml-auto shrink-0">
                Start here
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 pl-7 text-sm">
            {pick.symbol && (
              <span className="font-mono font-medium">{pick.symbol}</span>
            )}
            <span className="font-mono text-xs text-muted-foreground">
              L{pick.startLine}
              {pick.endLine !== pick.startLine && `–${pick.endLine}`}
            </span>
            {pick.why && (
              <span className="text-xs text-muted-foreground">
                · {pick.why}
              </span>
            )}
          </div>
          <CodeReceipt
            path={pick.path}
            start={pick.startLine}
            end={pick.endLine}
            maxLines={14}
          />
        </div>
      ))}
    </div>
  );
}

/** What kind of answer this is, said plainly above it. */
export function AnswerNotice({ answer }: { answer: AskAnswer }) {
  const { ai, confidence } = answer;
  const why =
    ai.status === "limit"
      ? "Today’s free AI checks are used up, so this answer is from Synapse’s code graph only. AI checks reset tomorrow."
      : ai.status === "busy"
        ? "Lots of questions right now, so this answer is from Synapse’s code graph only. Ask again in a minute for an AI-checked answer."
        : ai.status === "checked"
          ? "AI read the closest code and found no clear answer to this question."
          : ai.status === "off"
            ? "AI checks aren’t switched on yet, so this answer is from Synapse’s code graph only."
            : "The AI check didn’t work this time, so this answer is from Synapse’s code graph only. Ask again to retry.";
  const unsure =
    (ai.status === "checked" && ai.notSure) || confidence === "low";
  return (
    <div
      className={cn(
        "flex animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both] gap-3 rounded-xl border p-4 text-sm",
        unsure
          ? "border-warning/30 bg-warning/[0.05]"
          : "border-white/[0.08] bg-card",
      )}
    >
      {unsure ? (
        <CircleHelp
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-warning"
        />
      ) : (
        <Info
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
      )}
      <div className="flex flex-col gap-1">
        <p className="font-medium">
          {unsure
            ? "Not sure: closest matches below, unverified"
            : confidence === "high"
              ? "Engine answer: please check the code"
              : "Best match: check the code before relying on it"}
        </p>
        <p className="text-muted-foreground">
          {why}
          {unsure &&
            " Try the words this repo uses (a function or folder name) for a sharper answer."}
        </p>
      </div>
    </div>
  );
}

/** A plain-words overview an AI model wrote from the repo map. */
export function OverviewSummary({
  summary,
  label = "Summarised by AI from the code map below",
}: {
  summary: string;
  label?: string;
}) {
  return (
    <div className="flex animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-2 rounded-xl border border-success/30 bg-success/[0.05] p-4">
      <p className="flex items-center gap-2 text-xs font-medium text-success">
        <ShieldCheck aria-hidden className="size-4" />
        {label}
      </p>
      <p className="text-sm leading-relaxed whitespace-pre-line">{summary}</p>
    </div>
  );
}

/** Nothing in the code matched: say so plainly and offer better questions. */
export function NoMatch({ onAsk }: { onAsk: (q: string) => void }) {
  return (
    <div className="flex animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-3 rounded-xl border border-warning/30 bg-warning/[0.05] p-4 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <CircleHelp aria-hidden className="size-4 text-warning" />
        No code clearly matches this question
      </p>
      <p className="text-muted-foreground">
        Ask about a place in the code, using words this repo uses: a feature, a
        function or a folder name. For the big picture, ask for its
        architecture.
      </p>
      <div className="flex flex-wrap gap-2">
        {[
          "Give me its architecture",
          "Where is routing handled?",
          "Where are errors handled?",
        ].map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onAsk(q)}
            className="rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 👍/👎 on an answer: anonymous, so we learn which answers miss. */
export function AnswerFeedback({
  owner,
  name,
  eventId,
}: {
  owner: string;
  name: string;
  eventId: string;
}) {
  const [vote, setVote] = useState<1 | -1 | null>(null);
  const send = (v: 1 | -1) => {
    setVote(v);
    publicApi.feedback(owner, name, eventId, v).catch(() => setVote(null));
  };
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      {vote ? (
        <span>
          {vote === 1
            ? "Thanks! Glad it helped."
            : "Thanks. We use this to fix answers that miss."}
        </span>
      ) : (
        <>
          <span>Was this the right code?</span>
          <button
            type="button"
            aria-label="Yes, right code"
            onClick={() => send(1)}
            className="rounded-md border px-2 py-1 transition-colors hover:border-success/50 hover:text-success"
          >
            <ThumbsUp aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="No, wrong code"
            onClick={() => send(-1)}
            className="rounded-md border px-2 py-1 transition-colors hover:border-destructive/50 hover:text-destructive"
          >
            <ThumbsDown aria-hidden className="size-3.5" />
          </button>
        </>
      )}
    </div>
  );
}
