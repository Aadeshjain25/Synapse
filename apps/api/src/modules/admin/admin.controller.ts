import {
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { PaymentStatus, Plan, ScanStatus } from '@prisma/client';

import type { NotifyConfig } from '../../config/notify.config';
import { PrismaService } from '../../core/database/prisma.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { monthKey } from '../plans/plans';

export class CountWindowDto {
  @ApiProperty() total!: number;
  @ApiProperty({ description: 'Last 24 hours' }) day!: number;
  @ApiProperty({ description: 'Last 7 days' }) week!: number;
}

export class AdminStatsDto {
  @ApiProperty({ type: CountWindowDto }) users!: CountWindowDto;
  @ApiProperty({ type: CountWindowDto }) workspaces!: CountWindowDto;
  @ApiProperty({ type: CountWindowDto }) repositories!: CountWindowDto;
  @ApiProperty({ description: 'Scans in the last 7 days by status' })
  scans!: { succeeded: number; failed: number; running: number };
  @ApiProperty({ description: 'Recent scan failures (newest first)' })
  recentFailures!: { repository: string; error: string; at: string }[];
  @ApiProperty() briefsThisMonth!: number;
  @ApiProperty() aiConnectedUsers!: number;
  @ApiProperty({ description: 'Workspaces by plan in effect' })
  plans!: {
    trial: number;
    free: number;
    pro: number;
    team: number;
    growth: number;
  };
  @ApiProperty() paymentsThisMonth!: number;
  @ApiProperty({ description: 'Paid this month, in rupees' })
  revenueThisMonthInr!: number;
  @ApiProperty() generatedAt!: string;
}

const HOUR = 3_600_000;

@Injectable()
export class AdminService {
  private readonly admins: string[];

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.admins = config.getOrThrow<NotifyConfig>('notify').adminEmails;
  }

  async assertAdmin(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!user || !this.admins.includes(user.email.toLowerCase())) {
      throw new ForbiddenException('Admins only.');
    }
  }

  async stats(now = new Date()): Promise<AdminStatsDto> {
    const day = new Date(now.getTime() - 24 * HOUR);
    const week = new Date(now.getTime() - 7 * 24 * HOUR);
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const windows = async (
      count: (where: { createdAt?: { gte: Date } }) => Promise<number>,
    ): Promise<CountWindowDto> => {
      const [total, d, w] = await Promise.all([
        count({}),
        count({ createdAt: { gte: day } }),
        count({ createdAt: { gte: week } }),
      ]);
      return { total, day: d, week: w };
    };

    const [
      users,
      workspaces,
      repositories,
      scanGroups,
      failures,
      briefs,
      tokens,
      grants,
      wsPlans,
      payments,
    ] = await Promise.all([
      windows((where) => this.prisma.user.count({ where })),
      windows((where) => this.prisma.workspace.count({ where })),
      windows((where) => this.prisma.repository.count({ where })),
      this.prisma.scan.groupBy({
        by: ['status'],
        where: { createdAt: { gte: week } },
        _count: { _all: true },
      }),
      this.prisma.scan.findMany({
        where: { status: ScanStatus.FAILED, createdAt: { gte: week } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          error: true,
          createdAt: true,
          repository: { select: { fullName: true } },
        },
      }),
      this.prisma.workspaceUsage.aggregate({
        where: { month: monthKey(now) },
        _sum: { briefs: true },
      }),
      this.prisma.apiToken.findMany({
        where: { lastUsedAt: { not: null } },
        select: { userId: true },
        distinct: ['userId'],
      }),
      this.prisma.oAuthGrant.findMany({
        where: { revokedAt: null },
        select: { userId: true },
        distinct: ['userId'],
      }),
      this.prisma.workspace.findMany({
        select: { plan: true, trialEndsAt: true, paidUntil: true },
      }),
      this.prisma.payment.aggregate({
        where: { status: PaymentStatus.PAID, paidAt: { gte: monthStart } },
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);

    const scans = { succeeded: 0, failed: 0, running: 0 };
    for (const g of scanGroups) {
      if (g.status === ScanStatus.SUCCEEDED) scans.succeeded += g._count._all;
      else if (g.status === ScanStatus.FAILED) scans.failed += g._count._all;
      else scans.running += g._count._all;
    }

    const plans = { trial: 0, free: 0, pro: 0, team: 0, growth: 0 };
    for (const w of wsPlans) {
      const paid = w.plan !== Plan.FREE && (!w.paidUntil || w.paidUntil > now);
      if (paid) {
        if (w.plan === Plan.PRO) plans.pro++;
        else if (w.plan === Plan.TEAM) plans.team++;
        else plans.growth++;
      } else if (w.trialEndsAt && w.trialEndsAt > now) plans.trial++;
      else plans.free++;
    }

    return {
      users,
      workspaces,
      repositories,
      scans,
      recentFailures: failures.map((f) => ({
        repository: f.repository.fullName,
        error: f.error ?? 'unknown',
        at: f.createdAt.toISOString(),
      })),
      briefsThisMonth: briefs._sum.briefs ?? 0,
      aiConnectedUsers: new Set([
        ...tokens.map((t) => t.userId),
        ...grants.map((g) => g.userId),
      ]).size,
      plans,
      paymentsThisMonth: payments._count._all,
      revenueThisMonthInr: (payments._sum.amount ?? 0) / 100,
      generatedAt: now.toISOString(),
    };
  }
}

/** Numbers for the founder: signups, scans, briefs, plans and revenue. */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('stats')
  @ApiOperation({ summary: 'Product numbers (ADMIN_EMAILS only)' })
  @ApiOkResponse({ type: AdminStatsDto })
  @ApiForbiddenResponse({ description: 'Not an admin.' })
  async stats(@CurrentUser() user: AuthenticatedUser): Promise<AdminStatsDto> {
    await this.admin.assertAdmin(user.id);
    return this.admin.stats();
  }
}

@Module({ controllers: [AdminController], providers: [AdminService] })
export class AdminModule {}
