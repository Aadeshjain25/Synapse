import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Plan, WorkspaceRole } from '@prisma/client';

import type { AppConfig } from '../../config/app.config';
import type { NotifyConfig } from '../../config/notify.config';
import { PrismaService } from '../../core/database/prisma.service';
import { EmailService } from './email.service';
import { emails, type Ctx } from './templates';

const DAY_MS = 86_400_000;
/** How often the trial-ending sweep runs. */
const SWEEP_EVERY_MS = 6 * 60 * 60_000;

/**
 * Product emails. Every method is fire-and-forget: it never throws, so a
 * failed email can't break signup, a scan or a payment.
 */
@Injectable()
export class NotificationsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(NotificationsService.name);
  private readonly ctx: Ctx;
  private readonly nodeEnv: string;
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    config: ConfigService,
  ) {
    const app = config.getOrThrow<AppConfig>('app');
    const notify = config.getOrThrow<NotifyConfig>('notify');
    this.ctx = { webUrl: app.webUrl, support: notify.supportEmail };
    this.nodeEnv = app.nodeEnv;
  }

  onApplicationBootstrap(): void {
    if (this.nodeEnv === 'test') return;
    const first = setTimeout(() => void this.sweepTrials(), 60_000);
    const every = setInterval(() => void this.sweepTrials(), SWEEP_EVERY_MS);
    first.unref();
    every.unref();
    this.timers = [first, every];
  }

  onApplicationShutdown(): void {
    this.timers.forEach((t) => clearTimeout(t));
  }

  /** The 6-digit password reset code. Returns whether the email went out. */
  resetCode(to: string, code: string): Promise<boolean> {
    return this.email.send(to, emails.resetCode(this.ctx, code));
  }

  /** The 6-digit sign-up code. Returns whether the email went out. */
  emailCode(to: string, code: string): Promise<boolean> {
    return this.email.send(to, emails.emailCode(this.ctx, code));
  }

  async welcome(userId: string): Promise<void> {
    await this.safe('welcome', async () => {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        include: { memberships: { take: 1, orderBy: { createdAt: 'asc' } } },
      });
      const ws = user?.memberships[0]?.workspaceId;
      if (!user || !ws) return;
      await this.email.send(
        user.email,
        emails.welcome(this.ctx, user.name, ws),
      );
    });
  }

  async scanFinished(
    repositoryId: string,
    outcome: { ok: true } | { ok: false; reason: string },
    requestedById: string | null,
  ): Promise<void> {
    await this.safe('scan', async () => {
      const repo = await this.prisma.repository.findUnique({
        where: { id: repositoryId },
        select: { fullName: true, workspaceId: true },
      });
      if (!repo) return;
      const to = requestedById
        ? await this.userEmail(requestedById)
        : await this.admins(repo.workspaceId);
      const mail = outcome.ok
        ? emails.scanReady(
            this.ctx,
            repo.fullName,
            repo.workspaceId,
            repositoryId,
          )
        : emails.scanFailed(
            this.ctx,
            repo.fullName,
            outcome.reason,
            repo.workspaceId,
            repositoryId,
          );
      await this.email.send(to, mail);
    });
  }

  async briefsWarning(
    workspaceId: string,
    used: number,
    limit: number,
    plan: string,
  ): Promise<void> {
    await this.safe('briefs', async () => {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { name: true },
      });
      if (!ws) return;
      await this.email.send(
        await this.admins(workspaceId),
        emails.briefsWarning(this.ctx, ws.name, workspaceId, used, limit, plan),
      );
    });
  }

  async paymentReceipt(paymentId: string): Promise<void> {
    await this.safe('receipt', async () => {
      const p = await this.prisma.payment.findUnique({
        where: { id: paymentId },
        include: { workspace: { select: { name: true, paidUntil: true } } },
      });
      if (!p?.paymentId) return;
      const to = p.createdById
        ? await this.userEmail(p.createdById)
        : await this.admins(p.workspaceId);
      const until = (p.workspace.paidUntil ?? new Date()).toLocaleDateString(
        'en-IN',
        { day: 'numeric', month: 'short', year: 'numeric' },
      );
      const amount = `₹${(p.amount / 100).toLocaleString('en-IN')}`;
      const plan = p.plan.charAt(0) + p.plan.slice(1).toLowerCase();
      await this.email.send(
        to,
        emails.paymentReceipt(
          this.ctx,
          p.workspace.name,
          p.workspaceId,
          plan,
          amount,
          until,
          p.paymentId,
        ),
      );
    });
  }

  /** Emails owners of unpaid workspaces whose trial ends within 3 days, once. */
  async sweepTrials(now = new Date()): Promise<number> {
    if (!this.email.enabled) return 0;
    let sent = 0;
    await this.safe('trial sweep', async () => {
      const due = await this.prisma.workspace.findMany({
        where: {
          trialReminderSentAt: null,
          trialEndsAt: { gt: now, lte: new Date(now.getTime() + 3 * DAY_MS) },
          OR: [{ plan: Plan.FREE }, { paidUntil: { lt: now } }],
        },
        select: { id: true, name: true, trialEndsAt: true },
        take: 200,
      });
      for (const ws of due) {
        // Claim first, so two instances never send the same reminder.
        const { count } = await this.prisma.workspace.updateMany({
          where: { id: ws.id, trialReminderSentAt: null },
          data: { trialReminderSentAt: now },
        });
        if (count === 0 || !ws.trialEndsAt) continue;
        const days = Math.max(
          1,
          Math.ceil((ws.trialEndsAt.getTime() - now.getTime()) / DAY_MS),
        );
        const to = await this.admins(ws.id, true);
        if (
          await this.email.send(
            to,
            emails.trialEnding(this.ctx, ws.name, ws.id, days),
          )
        )
          sent++;
      }
    });
    return sent;
  }

  private async userEmail(userId: string): Promise<string[]> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    return u ? [u.email] : [];
  }

  /** Emails of the workspace's owners (and admins unless ownersOnly). */
  private async admins(
    workspaceId: string,
    ownersOnly = false,
  ): Promise<string[]> {
    const rows = await this.prisma.membership.findMany({
      where: {
        workspaceId,
        role: ownersOnly
          ? WorkspaceRole.OWNER
          : { in: [WorkspaceRole.OWNER, WorkspaceRole.ADMIN] },
      },
      select: { user: { select: { email: true } } },
    });
    return rows.map((r) => r.user.email);
  }

  private async safe(what: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      this.logger.warn(
        `${what} email skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
