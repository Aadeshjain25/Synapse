import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Membership } from '@prisma/client';

import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import {
  ExploreFileDto,
  ExploreOverviewDto,
  FilePathQueryDto,
  FileStoryDto,
  FindingDto,
  FindingsQueryDto,
  SourceDto,
} from './explore.dto';
import { ExploreService } from './explore.service';

@ApiTags('explore')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@ApiNotFoundResponse({
  description: 'Workspace, repository or file not found (or not yours).',
})
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/repositories/:repositoryId/explore')
export class ExploreController {
  constructor(private readonly explore: ExploreService) {}

  @Get()
  @ApiOperation({
    summary: 'Scan status, finding counts and history counts (MEMBER+)',
  })
  @ApiOkResponse({ type: ExploreOverviewDto })
  overview(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
  ): Promise<ExploreOverviewDto> {
    return this.explore.overview(membership.workspaceId, repositoryId);
  }

  @Get('files')
  @ApiOperation({
    summary: 'Every source file in the latest scan, with counts (MEMBER+)',
  })
  @ApiOkResponse({ type: ExploreFileDto, isArray: true })
  files(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
  ): Promise<ExploreFileDto[]> {
    return this.explore.files(membership.workspaceId, repositoryId);
  }

  @Get('file')
  @ApiOperation({
    summary:
      "One file's story: why, who knows it, callers, imports, findings (MEMBER+)",
  })
  @ApiOkResponse({ type: FileStoryDto })
  file(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
    @Query() query: FilePathQueryDto,
  ): Promise<FileStoryDto> {
    return this.explore.file(membership.workspaceId, repositoryId, query.path);
  }

  @Get('source')
  @ApiOperation({
    summary:
      'File contents at the scanned commit, for code receipts (MEMBER+). Read live from GitHub, never stored.',
  })
  @ApiOkResponse({ type: SourceDto })
  source(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
    @Query() query: FilePathQueryDto,
  ): Promise<SourceDto> {
    return this.explore.source(
      membership.workspaceId,
      repositoryId,
      query.path,
    );
  }

  @Get('findings')
  @ApiOperation({ summary: 'Cleanup findings of the latest scan (MEMBER+)' })
  @ApiOkResponse({ type: FindingDto, isArray: true })
  findings(
    @CurrentMembership() membership: Membership,
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
    @Query() query: FindingsQueryDto,
  ): Promise<FindingDto[]> {
    return this.explore.findings(membership.workspaceId, repositoryId, query);
  }
}
