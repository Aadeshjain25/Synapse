/* global process */
/**
 * The browser only ever talks to this Next.js origin. Requests to /api/v1/* are
 * proxied to the NestJS API, so auth cookies are first-party in every
 * environment (localhost, Vercel + Render, custom domain) and no CORS is needed.
 *
 * API_INTERNAL_URL = where the Next.js server can reach the API (no trailing slash).
 */
const apiUrl = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiUrl}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
