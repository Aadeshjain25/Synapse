import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Plan, RepositoryStatus, RepositoryVisibility } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import type { PlanDto } from './plans.dto';
import {
  effectivePlan,
  monthKey,
  nextReset,
  PLAN_LABEL,
  PLAN_LIMITS,
  UPGRADE_HINT,
  type PlanLimits,
  type EffectivePlan,
} from './plans';
import { NotificationsService } from '../notifications/notifications.service';

const PLAN_FIELDS = {
  plan: true,
  trialEndsAt: true,
  paidUntil: true,
  seats: true,
  nextPlan: true,
  nextSeats: true,
  nextPaidUntil: true,
} as const;

const PUBLIC = RepositoryVisibility.PUBLIC;

/** Thrown when an action would go over the workspace's plan. */
export class PlanLimitError extends ForbiddenException {}

/**
 * Plans and limits. Every check reads the workspace's current plan, so an
 * upgrade (or a trial ending) takes effect on the next request.
 */
@Injectable()
export class PlansService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notify?: NotificationsService,
  ) {}

  async current(workspaceId: string): Promise<EffectivePlan> {
    const ws = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: PLAN_FIELDS,
    });
    return effectivePlan(ws, new Date());
  }

  async summary(workspaceId: string): Promise<PlanDto> {
    const now = new Date();
    const ws = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: PLAN_FIELDS,
    });
    const eff = effectivePlan(ws, now);
    const scheduled =
      ws.nextPlan &&
      ws.nextPaidUntil &&
      ws.nextPaidUntil > now &&
      eff.plan !== ws.nextPlan
        ? { plan: ws.nextPlan, startsAt: ws.paidUntil?.toISOString() ?? null }
        : null;
    const [developers, repos, usage] = await Promise.all([
      this.seats(workspaceId),
      this.repositoryCounts(workspaceId),
      this.prisma.workspaceUsage.findUnique({
        where: {
          workspaceId_month: { workspaceId, month: monthKey(now) },
        },
      }),
    ]);
    const counted = countRepos(repos, eff.limits);
    return {
      plan: eff.plan,
      seats: eff.seats,
      paidPlan: ws.plan,
      trial: eff.trial,
      trialEndsAt: eff.trial ? (ws.trialEndsAt?.toISOString() ?? null) : null,
      paidUntil:
        !eff.trial && eff.plan !== 'FREE'
          ? ((eff.plan === ws.plan
              ? ws.paidUntil
              : ws.nextPaidUntil
            )?.toISOString() ?? null)
          : null,
      limits: eff.limits,
      usage: {
        developers,
        repositories: counted.repositories,
        publicRepositories: counted.publicRepositories,
        briefs: usage?.briefs ?? 0,
        aiChecks: usage?.aiChecks ?? 0,
      },
      scheduled: scheduled && {
        ...scheduled,
        seats: scheduled.plan === Plan.TEAM ? (ws.nextSeats ?? null) : null,
      },
      resetsAt: nextReset(now).toISOString(),
    };
  }

  /**
   * Throws unless repositories of these visibilities fit the plan on top of
   * the ones connected. On Free, public repositories have their own allowance.
   */
  async assertRepositories(
    workspaceId: string,
    adding: RepositoryVisibility[],
  ): Promise<void> {
    if (adding.length === 0) return;
    const { plan, limits } = await this.current(workspaceId);
    const have = await this.repositoryCounts(workspaceId);
    const publicAdded = adding.filter((v) => v === PUBLIC).length;
    const after = countRepos(
      {
        public: have.public + publicAdded,
        other: have.other + adding.length - publicAdded,
      },
      limits,
    );
    const now = countRepos(have, limits);
    const name = PLAN_LABEL[plan];
    if (
      limits.publicRepositories > 0 &&
      after.publicRepositories > limits.publicRepositories
    ) {
      throw new PlanLimitError(
        `The ${name} plan includes ${plural(limits.publicRepositories, 'public repository', 'public repositories')}` +
          ` and this workspace has ${now.publicRepositories}. ${UPGRADE_HINT}`,
      );
    }
    if (after.repositories > limits.repositories) {
      const kind = limits.publicRepositories > 0 ? 'private ' : '';
      throw new PlanLimitError(
        `The ${name} plan includes ${plural(limits.repositories, `${kind}repository`, `${kind}repositories`)}` +
          ` and this workspace has ${now.repositories}. ${UPGRADE_HINT}`,
      );
    }
  }

  /** Throws unless these GitHub repos (some may be connected already) fit. */
  async assertGithubRepos(
    workspaceId: string,
    repos: { id: string; visibility: RepositoryVisibility }[],
  ): Promise<void> {
    const byId = new Map(repos.map((r) => [r.id, r.visibility]));
    const already = await this.prisma.repository.findMany({
      where: {
        workspaceId,
        githubRepoId: { in: [...byId.keys()] },
        status: { not: RepositoryStatus.ARCHIVED },
      },
      select: { githubRepoId: true },
    });
    for (const r of already) byId.delete(r.githubRepoId);
    await this.assertRepositories(workspaceId, [...byId.values()]);
  }

  /** Throws unless one more member (or invitation) fits the plan. */
  async assertSeat(workspaceId: string, pendingIncluded = true): Promise<void> {
    const { plan, limits } = await this.current(workspaceId);
    const seats = await this.seats(workspaceId, pendingIncluded);
    if (seats + 1 > limits.developers) {
      throw new PlanLimitError(
        `The ${PLAN_LABEL[plan]} plan includes ${plural(limits.developers, 'developer', 'developers')}` +
          ` and this workspace has ${seats}${pendingIncluded ? ' (counting pending invitations)' : ''}. ${UPGRADE_HINT}`,
      );
    }
  }

  /**
   * May the PR bot comment on this repository? Paid plans: always. Free:
   * public repositories only, and only the first ones connected up to the
   * public allowance (a workspace back from a trial may have more).
   */
  async prBotAllowed(repo: {
    id: string;
    workspaceId: string;
    visibility: RepositoryVisibility;
  }): Promise<boolean> {
    const { limits } = await this.current(repo.workspaceId);
    if (limits.prBot) return true;
    if (!limits.prBotPublic || repo.visibility !== PUBLIC) return false;
    if (limits.publicRepositories <= 0) return true;
    const first = await this.prisma.repository.findMany({
      where: {
        workspaceId: repo.workspaceId,
        visibility: PUBLIC,
        status: { not: RepositoryStatus.ARCHIVED },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limits.publicRepositories,
      select: { id: true },
    });
    return first.some((r) => r.id === repo.id);
  }

  async assertPrBot(repo: {
    id: string;
    workspaceId: string;
    visibility: RepositoryVisibility;
  }): Promise<void> {
    if (await this.prBotAllowed(repo)) return;
    const { plan } = await this.current(repo.workspaceId);
    throw new PlanLimitError(
      `On ${PLAN_LABEL[plan]}, the PR bot runs on public repositories only` +
        ` (up to ${PLAN_LIMITS[Plan.FREE].publicRepositories}). For private ones, use Pro or Team. ${UPGRADE_HINT}`,
    );
  }

  /**
   * Counts one brief for this month, atomically, and returns null — or, when
   * the month's allowance is used up, the message to show instead.
   */
  async useBrief(workspaceId: string): Promise<string | null> {
    const now = new Date();
    const { plan, limits } = await this.current(workspaceId);
    const month = monthKey(now);
    const rows = await this.prisma.$queryRaw<{ briefs: number }[]>`
      INSERT INTO "workspace_usage" ("workspace_id", "month", "briefs", "updated_at")
      VALUES (${workspaceId}::uuid, ${month}, 1, now())
      ON CONFLICT ("workspace_id", "month") DO UPDATE
        SET "briefs" = "workspace_usage"."briefs" + 1, "updated_at" = now()
        WHERE "workspace_usage"."briefs" < ${limits.briefsPerMonth}
      RETURNING "briefs"`;
    if (rows.length > 0) {
      // Crossing 80% of the month's briefs: warn the admins, once.
      if (rows[0].briefs === Math.ceil(limits.briefsPerMonth * 0.8)) {
        void this.notify?.briefsWarning(
          workspaceId,
          rows[0].briefs,
          limits.briefsPerMonth,
          PLAN_LABEL[plan],
        );
      }
      return null;
    }
    const resets = nextReset(now).toISOString().slice(0, 10);
    return (
      `This workspace has used its ${limits.briefsPerMonth} Synapse briefs for this month ` +
      `(${PLAN_LABEL[plan]} plan; resets ${resets}). Carry on with the task without Synapse ` +
      `for now: search the repository as usual. To keep getting briefs, ask a workspace admin ` +
      `to upgrade. ${UPGRADE_HINT}`
    );
  }

  /**
   * Counts one AI-checked answer on the paid key for this month, atomically.
   * False when the month's allowance is used up (the answer then falls back
   * to the free tier for public code, or to the engine's own answer).
   */
  async useAiCheck(workspaceId: string): Promise<boolean> {
    const { limits } = await this.current(workspaceId);
    if (limits.aiChecksPerMonth <= 0) return false;
    const rows = await this.prisma.$queryRaw<{ ai_checks: number }[]>`
      INSERT INTO "workspace_usage" ("workspace_id", "month", "ai_checks", "updated_at")
      VALUES (${workspaceId}::uuid, ${monthKey(new Date())}, 1, now())
      ON CONFLICT ("workspace_id", "month") DO UPDATE
        SET "ai_checks" = "workspace_usage"."ai_checks" + 1, "updated_at" = now()
        WHERE "workspace_usage"."ai_checks" < ${limits.aiChecksPerMonth}
      RETURNING "ai_checks"`;
    return rows.length > 0;
  }

  /**
   * Counts one AI PR review for this month, atomically. False when the
   * plan's reviews are used up (Pro 100; Team 60 per developer; trial 60).
   */
  async useAiReview(workspaceId: string): Promise<boolean> {
    const { limits } = await this.current(workspaceId);
    if (limits.aiReviewsPerMonth <= 0) return false;
    const rows = await this.prisma.$queryRaw<{ ai_reviews: number }[]>`
      INSERT INTO "workspace_usage" ("workspace_id", "month", "ai_reviews", "updated_at")
      VALUES (${workspaceId}::uuid, ${monthKey(new Date())}, 1, now())
      ON CONFLICT ("workspace_id", "month") DO UPDATE
        SET "ai_reviews" = "workspace_usage"."ai_reviews" + 1, "updated_at" = now()
        WHERE "workspace_usage"."ai_reviews" < ${limits.aiReviewsPerMonth}
      RETURNING "ai_reviews"`;
    return rows.length > 0;
  }

  /** Whether the workspace is on a paid (or trial) plan: it uses the paid AI key. */
  async paidPlan(workspaceId: string): Promise<boolean> {
    const { plan } = await this.current(workspaceId);
    return plan !== Plan.FREE;
  }

  /**
   * The workspace whose paid AI checks a signed-in user spends: their
   * paying (or trialling) workspace on the biggest plan. Null: none.
   */
  async paidAiWorkspace(userId: string): Promise<string | null> {
    const now = new Date();
    const memberships = await this.prisma.membership.findMany({
      where: { userId },
      select: { workspace: { select: { id: true, ...PLAN_FIELDS } } },
    });
    const ranked = memberships
      .map((m) => ({
        id: m.workspace.id,
        eff: effectivePlan(m.workspace, now),
      }))
      .filter((w) => w.eff.plan !== Plan.FREE)
      .sort(
        (a, b) =>
          b.eff.limits.aiChecksPerMonth - a.eff.limits.aiChecksPerMonth ||
          a.id.localeCompare(b.id),
      );
    return ranked[0]?.id ?? null;
  }

  /** Connected (not archived) repositories, public and the rest. */
  private async repositoryCounts(
    workspaceId: string,
  ): Promise<{ public: number; other: number }> {
    const rows = await this.prisma.repository.groupBy({
      by: ['visibility'],
      where: { workspaceId, status: { not: RepositoryStatus.ARCHIVED } },
      _count: { _all: true },
    });
    let pub = 0;
    let other = 0;
    for (const r of rows) {
      if (r.visibility === PUBLIC) pub += r._count._all;
      else other += r._count._all;
    }
    return { public: pub, other };
  }

  /** Members plus pending invitations: what a plan's seats must cover. */
  developerCount(workspaceId: string): Promise<number> {
    return this.seats(workspaceId);
  }

  private async seats(
    workspaceId: string,
    pendingIncluded = true,
  ): Promise<number> {
    const [members, pending] = await Promise.all([
      this.prisma.membership.count({ where: { workspaceId } }),
      pendingIncluded
        ? this.prisma.workspaceInvitation.count({
            where: {
              workspaceId,
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: new Date() },
            },
          })
        : 0,
    ]);
    return members + pending;
  }
}

/**
 * What counts against each limit: with a public allowance (Free), public
 * repositories count on their own; otherwise every repository counts.
 */
export function countRepos(
  have: { public: number; other: number },
  limits: Pick<PlanLimits, 'publicRepositories'>,
): { repositories: number; publicRepositories: number } {
  return limits.publicRepositories > 0
    ? { repositories: have.other, publicRepositories: have.public }
    : {
        repositories: have.public + have.other,
        publicRepositories: have.public,
      };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
