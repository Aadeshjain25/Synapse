import { AppBackdrop } from "@/components/app/app-backdrop";
import { SlowHint } from "@/components/app/slow-hint";
import { LogoMark } from "@/components/brand/logo";

export function FullScreenLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-muted-foreground">
      <AppBackdrop />
      <LogoMark className="size-10 animate-pulse text-brand" />
      <p className="text-sm">{label}</p>
      <SlowHint active className="max-w-xs" />
    </div>
  );
}
