"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  clampSeats,
  formatInr,
  TEAM_MAX_SEATS,
  TEAM_MIN_SEATS,
  teamPriceInr,
} from "@/lib/plans";

import { PlanCta } from "./plan-cta";

/** − N + developers, and what that costs a month. */
export function SeatPicker({
  seats,
  onChange,
  atLeast = TEAM_MIN_SEATS,
  disabled = false,
}: {
  seats: number;
  onChange: (n: number) => void;
  atLeast?: number;
  disabled?: boolean;
}) {
  const low = clampSeats(atLeast, atLeast);
  // Typing "12" passes through "1": hold the text, apply it on blur or Enter.
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) onChange(clampSeats(Number(draft), atLeast));
    setDraft(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <div className="flex items-center rounded-lg border border-white/10">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="One developer fewer"
          disabled={disabled || seats <= low}
          onClick={() => onChange(clampSeats(seats - 1, atLeast))}
        >
          <Minus aria-hidden />
        </Button>
        <input
          type="number"
          inputMode="numeric"
          aria-label="Developers"
          min={low}
          max={TEAM_MAX_SEATS}
          value={draft ?? String(seats)}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          className="w-12 [appearance:textfield] bg-transparent text-center font-mono text-sm outline-none [&::-webkit-inner-spin-button]:appearance-none"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="One developer more"
          disabled={disabled || seats >= TEAM_MAX_SEATS}
          onClick={() => onChange(clampSeats(seats + 1, atLeast))}
        >
          <Plus aria-hidden />
        </Button>
      </div>
      <span className="text-sm whitespace-nowrap text-muted-foreground">
        developers ={" "}
        <span className="font-medium text-foreground">
          {formatInr(teamPriceInr(seats))}
        </span>{" "}
        / month
      </span>
    </div>
  );
}

/** Pricing page: pick a team size, see the total, carry it to checkout. */
export function TeamSeats({
  label,
  href,
  featured,
}: {
  label: string;
  href: string;
  featured: boolean;
}) {
  const [seats, setSeats] = useState(5);
  return (
    <div className="flex flex-col gap-4">
      <SeatPicker seats={seats} onChange={setSeats} />
      <PlanCta
        plan="TEAM"
        seats={seats}
        label={label}
        href={href}
        featured={featured}
      />
    </div>
  );
}
