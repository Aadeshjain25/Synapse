/* global process */
/**
 * The browser only ever talks to this Next.js origin. Requests to /api/v1/* are
 * proxied to the NestJS API, so auth cookies are first-party in every
 * environment (localhost, Vercel + Render, custom domain) and no CORS is needed.
 *
 * API_INTERNAL_URL = where the Next.js server can reach the API (no trailing slash).
 */
import { fileURLToPath } from "node:url";

const apiUrl = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

/**
 * The monorepo root. Pinned so Next.js doesn't guess it from a stray lockfile
 * higher up the disk (e.g. C:\Users\<you>\yarn.lock).
 */
const monorepoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  turbopack: { root: monorepoRoot },
  outputFileTracingRoot: monorepoRoot,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiUrl}/api/v1/:path*`,
      },
      // OAuth discovery for MCP clients ("Sign in with Synapse"): the issuer
      // and the MCP resource live on this origin.
      {
        source: "/.well-known/oauth-authorization-server/:path*",
        destination: `${apiUrl}/api/v1/oauth/metadata`,
      },
      {
        source: "/.well-known/oauth-authorization-server",
        destination: `${apiUrl}/api/v1/oauth/metadata`,
      },
      {
        source: "/.well-known/oauth-protected-resource/:path*",
        destination: `${apiUrl}/api/v1/oauth/protected-resource`,
      },
      {
        source: "/.well-known/oauth-protected-resource",
        destination: `${apiUrl}/api/v1/oauth/protected-resource`,
      },
    ];
  },
};

export default nextConfig;
