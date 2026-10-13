/**
 * Example questions answered from Synapse's own codebase. Used by the landing
 * hero and the Ask preview. Line numbers point at real code in apps/api — keep
 * them in sync when those files move.
 */
export interface Citation {
  n: number;
  dir: string;
  file: string;
  lines: string;
}

export interface DemoQuestion {
  q: string;
  a: string;
  meta: string;
  route: string;
  /** Which clusters of the hero graph the answer travels between. */
  clusters: [number, number];
  cites: Citation[];
}

const AUTH = "apps/api/src/modules/auth/";
const GITHUB = "apps/api/src/modules/github/";
const WORKSPACES = "apps/api/src/modules/workspaces/";

export const DEMO_QUESTIONS: DemoQuestion[] = [
  {
    q: "Where are refresh tokens rotated, and what happens on reuse?",
    a: "AuthService.refresh() issues a new token in the same session family and revokes the old one. If a revoked token is replayed after the 10-second grace window, the whole family is revoked and the user has to sign in again.",
    meta: "3 citations · 1.4s",
    route: "api → auth → database",
    clusters: [0, 2],
    cites: [
      { n: 1, dir: AUTH, file: "auth.service.ts", lines: "L114" },
      { n: 2, dir: AUTH, file: "auth.service.ts", lines: "L128–139" },
      { n: 3, dir: AUTH, file: "token.service.ts", lines: "L56" },
    ],
  },
  {
    q: "Who is allowed to connect a GitHub repository?",
    a: "Only workspace admins and owners. The connect route is guarded by @RequireRole(ADMIN); members can list repositories but can't connect or remove them.",
    meta: "3 citations · 1.1s",
    route: "web → api → github",
    clusters: [1, 3],
    cites: [
      {
        n: 1,
        dir: GITHUB,
        file: "github-workspace.controller.ts",
        lines: "L108–109",
      },
      { n: 2, dir: WORKSPACES, file: "workspace-roles.ts", lines: "L16–25" },
      {
        n: 3,
        dir: `${WORKSPACES}guards/`,
        file: "workspace-access.guard.ts",
        lines: "file",
      },
    ],
  },
  {
    q: "What happens when a repo is removed from the GitHub App?",
    a: "The installation_repositories webhook marks it DISCONNECTED inside one transaction. History is kept, and the repository comes back on its own if access is granted again.",
    meta: "3 citations · 1.2s",
    route: "github → api → database",
    clusters: [3, 2],
    cites: [
      { n: 1, dir: GITHUB, file: "github-webhooks.service.ts", lines: "L106" },
      {
        n: 2,
        dir: GITHUB,
        file: "github-webhooks.service.ts",
        lines: "L175–190",
      },
      {
        n: 3,
        dir: "packages/database/prisma/",
        file: "schema.prisma",
        lines: "Repository",
      },
    ],
  },
];

/** auth.service.ts L128–139, shown as the "receipt" for the first answer. */
export const DEMO_CODE = {
  path: `${AUTH}auth.service.ts`,
  cited: "L133–134",
  lines: [
    { n: 128, t: "if (session.revokedAt) {" },
    { n: 129, t: "  const recentlyRotated =" },
    { n: 130, t: "    session.replacedById !== null &&" },
    {
      n: 131,
      t: "    now.getTime() - session.revokedAt.getTime() < REFRESH_REUSE_GRACE_MS;",
    },
    { n: 132, t: "" },
    { n: 133, t: "  if (!recentlyRotated) {", hot: true },
    {
      n: 134,
      t: "    await this.revokeFamily(session.familyId, now);",
      hot: true,
    },
    { n: 135, t: "    this.logger.warn(…);" },
    { n: 138, t: "  }" },
    {
      n: 139,
      t: "  throw new UnauthorizedException('Refresh token has been revoked.');",
    },
  ],
};
