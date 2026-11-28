import {
  Controller,
  Get,
  NotFoundException,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Membership } from '@prisma/client';
import { WorkspaceRole } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { RequireRole } from '../workspaces/decorators/require-role.decorator';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import { backtest, type BacktestReport, type HistoryChange } from './backtest';
import { HistorySyncService } from './history-sync.service';

class HistoryStatusDto {
  @ApiPropertyOptional({ nullable: true, type: Date })
  historySyncedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  historySyncError!: string | null;

  @ApiProperty({ example: 212 })
  pullRequests!: number;

  @ApiProperty({ example: { CANDIDATE: 40, CONFIRMED: 3, REJECTED: 1 } })
  decisions!: Record<string, number>;
}

@ApiTags('history')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@ApiNotFoundResponse({
  description: 'Workspace or repository not found (or not yours).',
})
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/repositories/:repositoryId/history')
export class HistoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly history: HistorySyncService,
  ) {}

  @Post('sync')
  @RequireRole(WorkspaceRole.ADMIN)
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Full re-sync of GitHub history (ADMIN+). Runs in the background.',
  })
  @ApiAcceptedResponse({ schema: { example: { queued: true } } })
  async sync(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
  ): Promise<{ queued: boolean }> {
    await this.findRepository(membership.workspaceId, repositoryId);
    // Manual sync re-reads everything, so improved rules apply to old PRs too.
    const id = await this.history.enqueue(repositoryId, true);
    return { queued: id !== null };
  }

  @Get()
  @ApiOperation({ summary: 'History sync status and counts (MEMBER+)' })
  @ApiOkResponse({ type: HistoryStatusDto })
  async status(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
  ): Promise<HistoryStatusDto> {
    const repo = await this.findRepository(
      membership.workspaceId,
      repositoryId,
    );
    const [pullRequests, grouped] = await Promise.all([
      this.prisma.pullRequest.count({ where: { repositoryId } }),
      this.prisma.decision.groupBy({
        by: ['status'],
        where: { repositoryId },
        _count: { _all: true },
      }),
    ]);
    return {
      historySyncedAt: repo.historySyncedAt,
      historySyncError: repo.historySyncError,
      pullRequests,
      decisions: Object.fromEntries(
        grouped.map((g) => [g.status, g._count._all]),
      ),
    };
  }

  @Get('backtest')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Would have caught: replay stored history with the fixed-before warning (MEMBER+)',
    description:
      'For each past merged change, whether the warning would have fired and whether a bug fix touched the same files within 60 days. Reports flagged, caught, false alarms and missed.',
  })
  @ApiOkResponse({
    schema: {
      example: {
        status: 'ready',
        scored: 120,
        flagged: 40,
        caught: 6,
        falseAlarms: 34,
        missed: 3,
      },
    },
  })
  async backtest(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
  ): Promise<BacktestReport> {
    await this.findRepository(membership.workspaceId, repositoryId);
    const [pulls, commits] = await Promise.all([
      this.prisma.pullRequest.findMany({
        where: { repositoryId, mergedAt: { not: null } },
        select: {
          number: true,
          title: true,
          mergedAt: true,
          files: { select: { path: true } },
        },
      }),
      this.prisma.commitRef.findMany({
        where: { repositoryId, NOT: { paths: { isEmpty: true } } },
        select: { message: true, paths: true, committedAt: true },
      }),
    ]);
    const history: HistoryChange[] = pulls.map((p) => ({
      title: p.title,
      paths: p.files.map((f) => f.path),
      at: p.mergedAt!,
      pr: p.number,
    }));
    // Squash merges show up twice (PR + its commit): keep the PR.
    const prTitles = new Set(history.map((h) => h.title));
    for (const c of commits) {
      const title = c.message.split('\n')[0];
      if (prTitles.has(title.replace(/ \(#\d+\)$/, ''))) continue;
      history.push({ title, paths: c.paths, at: c.committedAt });
    }
    return backtest(history);
  }

  private async findRepository(workspaceId: string, repositoryId: string) {
    const repo = await this.prisma.repository.findFirst({
      where: { id: repositoryId, workspaceId },
    });
    if (!repo) throw new NotFoundException('Repository not found.');
    return repo;
  }
}
