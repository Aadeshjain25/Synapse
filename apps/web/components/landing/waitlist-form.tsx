"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, ChevronDown, Loader2 } from "lucide-react";

import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { TEAM_SIZES, waitlistApi } from "@/lib/waitlist";
import { cn } from "@/lib/utils";

export function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [more, setMore] = useState(false);
  const [details, setDetails] = useState({
    name: "",
    company: "",
    role: "",
    teamSize: "",
    message: "",
  });
  const [status, setStatus] = useState<"idle" | "pending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const set =
    (key: keyof typeof details) => (e: { target: { value: string } }) =>
      setDetails((d) => ({ ...d, [key]: e.target.value }));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("pending");
    setError(null);
    const clean = Object.fromEntries(
      Object.entries(details).filter(([, v]) => v.trim()),
    );
    try {
      await waitlistApi.join({
        email: email.trim(),
        ...clean,
        source: more ? "design-partner" : "landing",
      });
      setStatus("done");
    } catch (e) {
      setError(errorMessage(e));
      setStatus("idle");
    }
  }

  if (status === "done") {
    return (
      <div
        role="status"
        className="flex animate-[fade-up_.45s_cubic-bezier(.2,.7,.2,1)_both] flex-col items-center gap-3 py-4"
      >
        <div className="relative">
          <div
            aria-hidden
            className="absolute inset-0 scale-150 rounded-full bg-brand/30 blur-xl"
          />
          <LogoMark className="relative size-12" />
        </div>
        <p className="flex items-center gap-2 text-lg font-medium">
          <CheckCircle2 className="size-5 text-success" aria-hidden />
          You&apos;re on the list.
        </p>
        <p className="max-w-sm text-sm text-muted-foreground">
          We&apos;re onboarding teams one at a time. We&apos;ll email{" "}
          <span className="text-foreground">{email.trim()}</span>
          {" when it's your turn."}
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex w-full max-w-[520px] flex-col gap-3 text-left"
    >
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Label htmlFor="waitlist-email" className="sr-only">
          Work email
        </Label>
        <Input
          id="waitlist-email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
          className="h-12 bg-background px-4 text-[15px]"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button
          type="submit"
          size="lg"
          className="h-12 shrink-0 px-5 font-semibold"
          disabled={status === "pending" || !email.trim()}
        >
          {status === "pending" && (
            <Loader2 className="animate-spin" aria-hidden />
          )}
          Request early access
        </Button>
      </div>

      <button
        type="button"
        aria-expanded={more}
        aria-controls="waitlist-more"
        onClick={() => setMore((m) => !m)}
        className="flex w-fit items-center gap-1.5 self-center text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        Apply as a design partner
        <ChevronDown
          className={cn("size-4 transition-transform", more && "rotate-180")}
          aria-hidden
        />
      </button>

      {more && (
        <div
          id="waitlist-more"
          className="grid animate-[fade-up_.3s_ease-out_both] grid-cols-1 gap-3 rounded-xl border bg-background/60 p-4 sm:grid-cols-2"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wl-name">Name</Label>
            <Input
              id="wl-name"
              autoComplete="name"
              maxLength={100}
              value={details.name}
              onChange={set("name")}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wl-company">Company</Label>
            <Input
              id="wl-company"
              autoComplete="organization"
              maxLength={120}
              value={details.company}
              onChange={set("company")}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wl-role">Your role</Label>
            <Input
              id="wl-role"
              placeholder="Engineering manager"
              maxLength={80}
              value={details.role}
              onChange={set("role")}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wl-size">Engineering team</Label>
            <NativeSelect
              id="wl-size"
              value={details.teamSize}
              onChange={set("teamSize")}
            >
              <option value="">Select size</option>
              {TEAM_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} engineers
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="wl-message">
              What slows your team down in the codebase?
            </Label>
            <Textarea
              id="wl-message"
              maxLength={1000}
              placeholder="e.g. New hires take 6 weeks to ship their first feature."
              value={details.message}
              onChange={set("message")}
            />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-center text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
