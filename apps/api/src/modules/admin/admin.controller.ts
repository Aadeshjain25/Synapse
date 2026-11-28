import {
  Controller,
  ForbiddenException,
  Body,
  Get,
  HttpCode,
  Injectable,
  Module,
  Post,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsOptional, IsString } from 'class-validator';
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
import { actedOnRates } from '../pr-bot/acted-on';
import { PublicReposModule } from '../public-repos/public-repos.module';
import {
  POPULAR_REPOS,
  PublicReposService,
} from '../public-repos/public-repos.service';
import { CREATOR_SHARE } from '../auth/referral';

export class CountWindowDto {
  @ApiProperty() total!: number;
  @ApiProperty({ description: 'Last 24 hours' }) day!: number;
  @ApiProperty({ description: 'Last 7 days' }) week!: number;
}

export class PublicPagesDto {
  @ApiProperty({ type: CountWindowDto }) opens!: CountWindowDto;
  @ApiProperty({ type: CountWindowDto }) questions!: CountWindowDto;
  @ApiProperty({ description: 'Different browsers, last 7 days' })
  visitorsWeek!: number;
  @ApiProperty({
    description: 'Share of questions the AI checked, last 7 days',
  })
  aiCheckedWeek!: number;
  @ApiProperty() thumbsUp!: number;
  @ApiProperty() thumbsDown!: number;
  @ApiProperty({ description: 'Most opened repos, last 7 days' })
  topRepos!: { repo: string; opens: number }[];
  @ApiProperty({ description: 'Where visitors came from, last 7 days' })
  sources!: { source: string; visitors: number }[];
  @ApiProperty({ description: 'Latest questions, newest first' })
  recentQuestions!: {
    repo: string;
    question: string;
    aiStatus: string | null;
    topFile: string | null;
    vote: number | null;
    at: string;
  }[];
}

export class WarmReposDto {
  @ApiProperty({
    required: false,
    description: 'owner/name list; default: the popular list',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  repos?: string[];
}

export class ReferralRowDto {
  @ApiProperty() ref!: string;
  @ApiProperty({ description: 'Different browsers on the public pages' })
  visitors!: number;
  @ApiProperty() signups!: number;
  @ApiProperty() payingWorkspaces!: number;
  @ApiProperty({ description: 'Paid by referred users, in rupees' })
  revenueInr!: number;
  @ApiProperty({ description: 'Creator share of that revenue, in rupees' })
  shareInr!: number;
}

export class PrFlagRateDto {
  @ApiProperty({ example: 'broken_call' }) kind!: string;
  @ApiProperty() raised!: number;
  @ApiProperty({ description: 'Fixed, or the file changed in a later push' })
  acted!: number;
  @ApiProperty({ description: 'Still open when the PR merged or closed' })
  ignored!: number;
  @ApiProperty({ description: 'PR still open' }) open!: number;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'acted / (acted + ignored)',
  })
  actedRate!: number | null;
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
  @ApiProperty({ description: 'Public repo pages (asksynapse.in/github)' })
  publicPages!: PublicPagesDto;
  @ApiProperty({
    description:
      'Creator referral links (?ref=…), all time: visitors, signups, paying workspaces, revenue and the creator share',
  })
  referrals!: ReferralRowDto[];
  @ApiProperty({
    type: [PrFlagRateDto],
    description: 'PR bot flags raised in the last 90 days, by kind',
  })
  prFlags!: PrFlagRateDto[];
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
      select: { email: true, emailVerifiedAt: true },
    });
    // The email must be proven: otherwise anyone could sign up with an
    // admin address nobody has registered yet (support@…) and get in.
    if (
      !user?.emailVerifiedAt ||
      !this.admins.includes(user.email.toLowerCase())
    ) {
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
      flagGroups,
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
      this.prisma.prFlag.groupBy({
        by: ['kind', 'outcome'],
        where: { raisedAt: { gte: new Date(now.getTime() - 90 * 24 * HOUR) } },
        _count: { _all: true },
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
      publicPages: await this.publicPages(week, windows),
      referrals: await this.referrals(),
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
      prFlags: actedOnRates(
        flagGroups.map((g) => ({
          kind: g.kind,
          outcome: g.outcome,
          count: g._count._all,
        })),
      ),
      generatedAt: now.toISOString(),
    };
  }

  /** Creator links: who brought visitors, signups and paying workspaces. */
  async referrals(): Promise<ReferralRowDto[]> {
    const [signups, paid, visits] = await Promise.all([
      this.prisma.user.groupBy({
        by: ['referredBy'],
        where: { referredBy: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<
        { ref: string; workspaces: bigint; amount: bigint | null }[]
      >`
        SELECT u."referred_by" AS ref,
               COUNT(DISTINCT p."workspace_id") AS workspaces,
               SUM(p."amount") AS amount
        FROM "payments" p
        JOIN "users" u ON u."id" = p."created_by_id"
        WHERE p."status" = 'PAID' AND u."referred_by" IS NOT NULL
        GROUP BY u."referred_by"`,
      this.prisma.$queryRaw<{ ref: string; visitors: bigint }[]>`
        SELECT LOWER("referrer") AS ref,
               COUNT(DISTINCT "visitor") AS visitors
        FROM "public_events"
        WHERE "referrer" IS NOT NULL AND "referrer" !~ '\.'
        GROUP BY LOWER("referrer")`,
    ]);

    const rows = new Map<string, ReferralRowDto>();
    const row = (ref: string): ReferralRowDto => {
      let r = rows.get(ref);
      if (!r) {
        r = {
          ref,
          visitors: 0,
          signups: 0,
          payingWorkspaces: 0,
          revenueInr: 0,
          shareInr: 0,
        };
        rows.set(ref, r);
      }
      return r;
    };
    for (const s of signups) {
      if (s.referredBy) row(s.referredBy).signups = s._count._all;
    }
    for (const p of paid) {
      const r = row(p.ref);
      r.payingWorkspaces = Number(p.workspaces);
      r.revenueInr = Number(p.amount ?? 0) / 100;
      r.shareInr = Math.round(r.revenueInr * CREATOR_SHARE * 100) / 100;
    }
    // Only codes that brought a signup show up: plain ?ref=linkedin traffic
    // stays in the public pages' sources.
    for (const v of visits) {
      const r = rows.get(v.ref);
      if (r) r.visitors = Number(v.visitors);
    }
    return [...rows.values()].sort(
      (a, b) => b.revenueInr - a.revenueInr || b.signups - a.signups,
    );
  }

  private async publicPages(
    week: Date,
    windows: (
      count: (where: { createdAt?: { gte: Date } }) => Promise<number>,
    ) => Promise<CountWindowDto>,
  ): Promise<PublicPagesDto> {
    const ev = this.prisma.publicEvent;
    const recentWeek = { createdAt: { gte: week } };
    const [
      opens,
      questions,
      visitors,
      checked,
      asked,
      votes,
      top,
      refs,
      recent,
    ] = await Promise.all([
      windows((w) => ev.count({ where: { kind: 'open', ...w } })),
      windows((w) => ev.count({ where: { kind: 'ask', ...w } })),
      ev.findMany({
        where: { ...recentWeek, visitor: { not: null } },
        select: { visitor: true },
        distinct: ['visitor'],
      }),
      ev.count({ where: { kind: 'ask', aiStatus: 'checked', ...recentWeek } }),
      ev.count({ where: { kind: 'ask', ...recentWeek } }),
      ev.groupBy({
        by: ['vote'],
        where: { kind: 'ask', vote: { not: null } },
        _count: { _all: true },
      }),
      ev.groupBy({
        by: ['repo'],
        where: { kind: 'open', ...recentWeek },
        _count: { _all: true },
        orderBy: { _count: { repo: 'desc' } },
        take: 10,
      }),
      this.prisma.$queryRaw<{ source: string; visitors: bigint }[]>`
          SELECT COALESCE("referrer", 'direct') AS source,
                 COUNT(DISTINCT COALESCE("visitor", "id"::text)) AS visitors
          FROM "public_events"
          WHERE "created_at" >= ${week}
          GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
      ev.findMany({
        where: { kind: 'ask' },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          repo: true,
          question: true,
          aiStatus: true,
          topFile: true,
          vote: true,
          createdAt: true,
        },
      }),
    ]);
    const count = (v: number) =>
      votes.find((g) => g.vote === v)?._count._all ?? 0;
    return {
      opens,
      questions,
      visitorsWeek: visitors.length,
      aiCheckedWeek: asked ? Math.round((100 * checked) / asked) : 0,
      thumbsUp: count(1),
      thumbsDown: count(-1),
      topRepos: top.map((t) => ({ repo: t.repo, opens: t._count._all })),
      sources: refs.map((r) => ({
        source: r.source,
        visitors: Number(r.visitors),
      })),
      recentQuestions: recent.map((r) => ({
        repo: r.repo,
        question: r.question ?? '',
        aiStatus: r.aiStatus,
        topFile: r.topFile,
        vote: r.vote,
        at: r.createdAt.toISOString(),
      })),
    };
  }
}

/** Numbers for the founder: signups, scans, briefs, plans and revenue. */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly publicRepos: PublicReposService,
  ) {}

  @Post('warm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Scan popular public repos ahead of a launch (ADMIN_EMAILS only)',
  })
  async warm(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: WarmReposDto,
  ): Promise<{ repo: string; status: string; error?: string }[]> {
    await this.admin.assertAdmin(user.id);
    const repos = (dto.repos?.length ? dto.repos : POPULAR_REPOS)
      .map((r) => r.trim())
      .filter((r) => /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(r));
    return this.publicRepos.warm(repos);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Product numbers (ADMIN_EMAILS only)' })
  @ApiOkResponse({ type: AdminStatsDto })
  @ApiForbiddenResponse({ description: 'Not an admin.' })
  async stats(@CurrentUser() user: AuthenticatedUser): Promise<AdminStatsDto> {
    await this.admin.assertAdmin(user.id);
    return this.admin.stats();
  }
}

@Module({
  imports: [PublicReposModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
