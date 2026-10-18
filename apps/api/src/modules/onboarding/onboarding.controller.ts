import { Controller, Get, Injectable, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { RepositoryStatus, type Membership } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';

export class LatestReviewDto {
  @ApiProperty() repository!: string;
  @ApiProperty() repositoryId!: string;
  @ApiProperty() number!: number;
  @ApiPropertyOptional({ nullable: true, type: String }) url!: string | null;
}

export class OnboardingDto {
  @ApiProperty({ description: 'Active repositories' }) repositories!: number;
  @ApiProperty({ description: 'Repositories with a finished scan' })
  scanned!: number;
  @ApiProperty({ description: 'Repositories whose PR history is mined' })
  historySynced!: number;
  @ApiPropertyOptional({ type: LatestReviewDto, nullable: true })
  latestReview!: LatestReviewDto | null;
  @ApiProperty({
    description:
      'This user connected an AI agent (used a token, or signed in an app)',
  })
  aiConnected!: boolean;
}

@Injectable()
export class OnboardingService {
  constructor(private readonly prisma: PrismaService) {}

  async status(workspaceId: string, userId: string): Promise<OnboardingDto> {
    const active = { workspaceId, status: RepositoryStatus.ACTIVE };
    const [repositories, scanned, historySynced, review, usedToken, grant] =
      await Promise.all([
        this.prisma.repository.count({ where: active }),
        this.prisma.repository.count({
          where: { ...active, lastScannedAt: { not: null } },
        }),
        this.prisma.repository.count({
          where: { ...active, historySyncedAt: { not: null } },
        }),
        this.prisma.prReview.findFirst({
          where: { repository: active, commentId: { not: null } },
          orderBy: { updatedAt: 'desc' },
          include: {
            repository: { select: { fullName: true, htmlUrl: true } },
          },
        }),
        this.prisma.apiToken.count({
          where: {
            workspaceId,
            userId,
            revokedAt: null,
            lastUsedAt: { not: null },
          },
        }),
        this.prisma.oAuthGrant.count({
          where: { workspaceId, userId, revokedAt: null },
        }),
      ]);
    return {
      repositories,
      scanned,
      historySynced,
      latestReview: review
        ? {
            repository: review.repository.fullName,
            repositoryId: review.repositoryId,
            number: review.number,
            url: review.repository.htmlUrl
              ? `${review.repository.htmlUrl}/pull/${review.number}#issuecomment-${review.commentId}`
              : null,
          }
        : null,
      aiConnected: usedToken + grant > 0,
    };
  }
}

/** The "Get started" checklist: how far a workspace is from its first wow. */
@ApiTags('onboarding')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @ApiOperation({ summary: 'Getting-started progress for this workspace' })
  @ApiOkResponse({ type: OnboardingDto })
  status(@CurrentMembership() membership: Membership): Promise<OnboardingDto> {
    return this.onboarding.status(membership.workspaceId, membership.userId);
  }
}
