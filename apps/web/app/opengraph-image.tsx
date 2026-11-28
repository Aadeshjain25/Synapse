import { ImageResponse } from "next/og";

export const alt =
  "Synapse — Your AI writes the code. Synapse checks what it broke.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Social preview (LinkedIn, X, Slack): cited-node mark + tagline + a broken-call chip, like the PR bot shows. */
export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background:
          "radial-gradient(ellipse 60% 70% at 85% 30%, rgba(139,92,246,0.28), rgba(9,9,11,0) 70%), #09090b",
        color: "#fafafa",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <svg width="64" height="64" viewBox="0 0 64 64">
          <path
            d="M21 12 H12 V52 H21 M43 12 H52 V52 H43"
            fill="none"
            stroke="#fafafa"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="32" cy="32" r="14" fill="rgba(139,92,246,0.25)" />
          <circle cx="32" cy="32" r="8" fill="#8b5cf6" />
        </svg>
        <span style={{ fontSize: 40, fontWeight: 600 }}>Synapse</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span style={{ fontSize: 66, fontWeight: 600, letterSpacing: -2 }}>
          Your AI writes the code.
        </span>
        <span
          style={{
            fontSize: 66,
            fontWeight: 600,
            letterSpacing: -2,
            color: "#8b8b94",
          }}
        >
          Synapse checks what it broke.
        </span>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          padding: "14px 20px",
          borderRadius: 14,
          border: "1px solid #27272a",
          background: "#111113",
          fontSize: 26,
          fontFamily: "monospace",
          alignSelf: "flex-start",
        }}
      >
        <span
          style={{
            display: "flex",
            width: 16,
            height: 16,
            borderRadius: 8,
            background: "#dc2626",
          }}
        />
        <span>retry.ts:41</span>
        <span style={{ color: "#a1a1aa" }}>
          passes 2 arguments, now takes 3
        </span>
      </div>
    </div>,
    size,
  );
}
