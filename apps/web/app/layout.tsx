import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import { SITE } from "@/lib/site";

import { Providers } from "./providers";
import "./globals.css";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
});
const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
});
/** Display face for big headings (OFL, from Fontsource). */
const bricolage = localFont({
  src: "./fonts/BricolageGrotesqueVF.woff2",
  variable: "--font-bricolage",
  weight: "200 800",
});
/** Serif italic accent for a word or two in headlines (OFL, from Fontsource). */
const instrumentSerif = localFont({
  src: [
    { path: "./fonts/InstrumentSerif-Regular.woff2", style: "normal" },
    { path: "./fonts/InstrumentSerif-Italic.woff2", style: "italic" },
  ],
  weight: "400",
  variable: "--font-instrument-serif",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: SITE.seoTitle, template: "%s · Synapse" },
  description: SITE.seoDescription,
  applicationName: SITE.name,
  keywords: [
    "Synapse",
    "Synapse MCP",
    "Ask Synapse",
    "codebase memory",
    "Claude Code",
    "Cursor",
    "MCP server",
    "reduce Claude Code tokens",
    "Claude Code usage limit",
    "AI coding agent context",
  ],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: SITE.name,
    title: SITE.seoTitle,
    description: SITE.seoDescription,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE.seoTitle,
    description: SITE.seoDescription,
  },
};

export const viewport: Viewport = {
  themeColor: "#09090b",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${bricolage.variable} ${instrumentSerif.variable}`}
      >
        <Providers>{children}</Providers>
        <Analytics />
      </body>
    </html>
  );
}
