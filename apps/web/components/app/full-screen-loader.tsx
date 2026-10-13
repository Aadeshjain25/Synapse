import { LogoMark } from "@/components/brand/logo";

export function FullScreenLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 text-muted-foreground">
      <LogoMark className="size-10 animate-pulse" />
      <p className="text-sm">{label}</p>
    </div>
  );
}
