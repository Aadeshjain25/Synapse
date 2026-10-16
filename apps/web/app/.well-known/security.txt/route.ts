import { buildSecurityTxt } from "@/lib/security-txt";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(buildSecurityTxt(), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
