import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Membership } from '@prisma/client';

import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import { ScanDto } from './dto/scan.dto';
import { ScansService } from './scans.service';

@ApiTags('scans')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@ApiNotFoundResponse({
  description: 'Workspace, repository or scan not found (or not yours).',
})
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/repositories/:repositoryId/scans')
export class ScansController {
  constructor(private readonly scans: ScansService) {}

  @Post()
  @UseGuards(VerifiedEmailGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Scan now (MEMBER+). Returns the pending scan if one exists.',
  })
  @ApiCreatedResponse({ type: ScanDto })
  create(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
  ): Promise<ScanDto> {
    return this.scans.requestForWorkspace(
      membership.workspaceId,
      repositoryId,
      membership.userId,
    );
  }

  @Get()
  @ApiOperation({ summary: 'Recent scans, newest first (MEMBER+)' })
  @ApiOkResponse({ type: ScanDto, isArray: true })
  list(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
  ): Promise<ScanDto[]> {
    return this.scans.list(membership.workspaceId, repositoryId);
  }

  @Get(':scanId')
  @ApiOperation({ summary: 'One scan with its status and stats (MEMBER+)' })
  @ApiOkResponse({ type: ScanDto })
  findOne(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
    @Param('scanId', ParseUUIDPipe) scanId: string,
  ): Promise<ScanDto> {
    return this.scans.findOne(membership.workspaceId, repositoryId, scanId);
  }
}
