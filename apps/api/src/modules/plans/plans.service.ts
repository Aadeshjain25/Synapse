import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Plan, RepositoryStatus } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import type { PlanDto } from './plans.dto';
import {
  effectivePlan,
  monthKey,
  nextReset,
  PLAN_LABEL,
  UPGRADE_HINT,
  type EffectivePlan,
} from './plans';
import { NotificationsService } from '../notifications/notifications.service';

const PLAN_FIELDS = {
  plan: true,
  trialEndsAt: true,
  paidUntil: true,
  nextPlan: true,
  nextPaidUntil: true,
} as const;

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
    const [developers, repositories, usage] = await Promise.all([
      this.seats(workspaceId),
      this.repositoryCount(workspaceId),
      this.prisma.workspaceUsage.findUnique({
        where: {
          workspaceId_month: { workspaceId, month: monthKey(now) },
        },
      }),
    ]);
    return {
      plan: eff.plan,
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
        repositories,
        briefs: usage?.briefs ?? 0,
        aiChecks: usage?.aiChecks ?? 0,
      },
      scheduled,
      resetsAt: nextReset(now).toISOString(),
    };
  }

  /** Throws unless `adding` more repositories fit the plan. */
  async assertRepositories(workspaceId: string, adding: number): Promise<void> {
    if (adding <= 0) return;
    const { plan, limits } = await this.current(workspaceId);
    const count = await this.repositoryCount(workspaceId);
    if (count + adding > limits.repositories) {
      throw new PlanLimitError(
        `The ${PLAN_LABEL[plan]} plan includes ${plural(limits.repositories, 'repository', 'repositories')}` +
          ` and this workspace has ${count}. ${UPGRADE_HINT}`,
      );
    }
  }

  /** Throws unless these GitHub repos (some may be connected already) fit. */
  async assertGithubRepos(
    workspaceId: string,
    githubRepoIds: string[],
  ): Promise<void> {
    const ids = [...new Set(githubRepoIds)];
    const already = await this.prisma.repository.count({
      where: {
        workspaceId,
        githubRepoId: { in: ids },
        status: { not: RepositoryStatus.ARCHIVED },
      },
    });
    await this.assertRepositories(workspaceId, ids.length - already);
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

  async prBotAllowed(workspaceId: string): Promise<boolean> {
    return (await this.current(workspaceId)).limits.prBot;
  }

  async assertPrBot(workspaceId: string): Promise<void> {
    const { plan, limits } = await this.current(workspaceId);
    if (!limits.prBot) {
      throw new PlanLimitError(
        `The PR bot is part of the Pro and Team plans; this workspace is on ${PLAN_LABEL[plan]}. ${UPGRADE_HINT}`,
      );
    }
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

  private repositoryCount(workspaceId: string): Promise<number> {
    return this.prisma.repository.count({
      where: { workspaceId, status: { not: RepositoryStatus.ARCHIVED } },
    });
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

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
